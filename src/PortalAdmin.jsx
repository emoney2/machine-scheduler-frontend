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
  design_approved: { title: "Design approved", yes: "Done, order entered", yesAction: "dismiss" },
  design_changes: { title: "Changes requested", yes: "Done, I updated it", yesAction: "dismiss" },
  reorder: { title: "Reorder", yes: "Done, I entered it", yesAction: "dismiss" },
  design_reply: { title: "Club replied on a design", yes: "Got it", yesAction: "dismiss" },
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
    const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch (_) {
    return "";
  }
}

const CHOICE_WORD = { love: "Keep", change: "Change", drop: "Not for us" };

function WorkOrder({ items }) {
  const cell = { padding: "6px 8px", borderBottom: "1px solid #eef0ec", textAlign: "left", verticalAlign: "top", fontSize: 14 };
  return (
    <div style={{ overflowX: "auto", margin: "8px 0" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 420 }}>
        <thead>
          <tr>
            <th style={cell}>Design</th><th style={cell}>Product</th><th style={cell}>Choice</th><th style={cell}>Qty</th><th style={cell}>Note</th>
          </tr>
        </thead>
        <tbody>
          {items.map((x, i) => (
            <tr key={i} style={{ opacity: x.reaction === "drop" ? 0.55 : 1 }}>
              <td style={cell}>{[x.letter, x.design].filter(Boolean).join(" ")}</td>
              <td style={cell}>{x.product}{x.asked ? " (draw it)" : ""}</td>
              <td style={cell}>{CHOICE_WORD[x.reaction] || ""}</td>
              <td style={cell}>{x.reaction === "drop" ? "" : x.qty || ""}</td>
              <td style={cell}>{x.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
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
  } else if (a.kind === "design_approved" || a.kind === "design_changes") {
    detail = a.kind === "design_approved"
      ? `${personName(m)} approved ${a.payload.designNo} and wants to order.`
      : `${personName(m)} wants changes to ${a.payload.designNo}.`;
    if (a.payload.note) extra.push(`"${a.payload.note}"`);
    if (a.payload.neededBy) extra.push(`Needed by ${when(a.payload.neededBy)}${a.payload.reason ? ` for ${a.payload.reason}` : ""}`);
  } else if (a.kind === "reorder") {
    detail = `${personName(m)} wants ${a.payload.quantity} more of ${a.payload.design || "order " + a.payload.orderNo} (${a.payload.product || ""}), from order ${a.payload.orderNo}. Last time: ${a.payload.lastQuantity || "?"}.`;
    if (a.payload.note) extra.push(`"${a.payload.note}"`);
    if (m && m.email) extra.push(m.email);
  } else if (a.kind === "club_updated") detail = `${personName(m)} changed ${(a.payload.changes || []).join(", ")}. ${a.payload.synced && a.payload.synced.indexOf("Directory") === 0 ? `Updated in ${a.payload.synced}.` : "Update the Directory by hand."}`;
  else if (a.kind === "design_reply") detail = `${personName(m)} on ${a.payload.designNo}${a.payload.letter ? ` (${a.payload.letter} ${a.payload.design || ""})` : ""}: "${a.payload.text}"`;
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
      {(a.kind === "design_approved" || a.kind === "design_changes") && (a.payload.items || []).length ? <WorkOrder items={a.payload.items} /> : null}
      <div style={S.row}>
        {a.kind === "design_approved" || a.kind === "design_changes" || a.kind === "design_reply" ? (
          <a style={{ ...S.yes, textDecoration: "none", display: "inline-block" }}
            href={`/headcover-studio?design=${encodeURIComponent(a.payload.designNo || "")}&alert=${a.kind === "design_reply" ? "latest" : encodeURIComponent(a.id)}`}>
            Open in the Studio
          </a>
        ) : null}
        {a.kind === "design_approved" ? (   // the order form with this approval's products ready to enter, one order each
          <a style={{ ...S.yes, textDecoration: "none", display: "inline-block" }} href={`/order?approval=${encodeURIComponent(a.id)}`}>
            Start orders
          </a>
        ) : null}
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

function ImportCustomers({ onDone }) {
  const [rows, setRows] = useState(null);
  const [picked, setPicked] = useState({});
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await axios.get(`${API_ROOT}/portal/admin/import/candidates`);
      const list = r.data.customers || [];
      setRows(list);
      const p = {};
      list.forEach((c) => { if (c.suggest) p[c.company] = true; });
      setPicked(p);
    } catch (e) {
      setError((e.response && e.response.data && e.response.data.error) || "Couldn't read the Directory.");
      setRows([]);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (rows === null) return <p style={S.empty}>Reading your Directory and orders</p>;
  const chosen = rows.filter((c) => picked[c.company] && !c.hasAccount);
  const shown = rows.filter((c) => filter === "all" || (filter === "in" ? picked[c.company] : !picked[c.company]));

  async function create() {
    if (!(await askFirst(`Create portal accounts for ${chosen.length} customers? Nothing is emailed to them.`, `Create ${chosen.length} accounts`))) return;
    setBusy(true);
    try {
      const r = await axios.post(`${API_ROOT}/portal/admin/import`, { companies: chosen.map((c) => c.company) });
      setResult(r.data);
      onDone();
      load();
    } catch (e) {
      setError((e.response && e.response.data && e.response.data.error) || "That didn't go through.");
    } finally {
      setBusy(false);
    }
  }

  const cell = { padding: "8px 10px", borderBottom: "1px solid #e6e6e3", verticalAlign: "top", fontSize: 14 };
  return (
    <div>
      <p style={S.sub}>
        Your Directory customers. Tick who gets a portal account. Their details come straight from the Directory and the
        buyer's email gets a ready login. <b>Nothing is emailed</b>; you'll send the launch invite separately.
      </p>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <button style={S.tab(filter === "all")} onClick={() => setFilter("all")}>All ({rows.length})</button>
        <button style={S.tab(filter === "in")} onClick={() => setFilter("in")}>Ticked ({rows.filter((c) => picked[c.company]).length})</button>
        <button style={S.tab(filter === "out")} onClick={() => setFilter("out")}>Left out</button>
        <span style={{ flex: 1 }} />
        <button style={S.yes} disabled={busy || !chosen.length} onClick={create}>
          {busy ? "Creating" : `Create ${chosen.length} accounts`}
        </button>
      </div>
      {error ? <p style={{ color: "#a13a2a", fontWeight: 600 }}>{error}</p> : null}
      {result ? (
        <div style={{ ...S.card, background: "#f4f7f4" }}>
          <b>Created {result.created.length} accounts.</b>
          {result.skipped.length ? <p style={S.meta}>Skipped: {result.skipped.map((x) => `${x.company} (${x.why})`).join(", ")}</p> : null}
        </div>
      ) : null}
      <div style={{ overflowX: "auto", background: "#fff", border: "1px solid #d7ddd3", borderRadius: 10 }}>
        <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 760 }}>
          <thead>
            <tr style={{ textAlign: "left", background: "#f6f6f4" }}>
              <th style={cell}></th><th style={cell}>Customer</th><th style={cell}>Buyer</th><th style={cell}>Where</th>
              <th style={cell}>Last order</th><th style={cell}>Why</th><th style={cell}>Missing</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.company} style={{ opacity: c.hasAccount ? 0.55 : 1 }}>
                <td style={cell}>
                  <input type="checkbox" disabled={c.hasAccount || !c.email} checked={!!picked[c.company] && !c.hasAccount}
                    onChange={(e) => setPicked((p) => ({ ...p, [c.company]: e.target.checked }))} aria-label={`Include ${c.company}`} />
                </td>
                <td style={cell}><b>{c.company}</b></td>
                <td style={cell}>
                  {c.contactFits ? <>{c.contact}<br /></> : null}
                  <span style={S.meta}>{c.email || "no email"}</span>
                  {c.others && c.others.length ? <><br /><span style={S.meta}>also gets a login: {c.others.join(", ")}</span></> : null}
                  {c.billingOnly && c.billingOnly.length ? <><br /><span style={S.meta}>billing only, no login: {c.billingOnly.join(", ")}</span></> : null}
                  {c.billingLogin ? (
                    <><br /><span style={{ ...S.meta, color: "#a13a2a" }}>Only email on file is an accounting inbox. Add the buyer's email in the Directory first.</span></>
                  ) : null}
                  {!c.contactFits && c.contact ? (
                    <><br /><span style={{ ...S.meta, color: "#8a5a00" }}>Directory says {c.contact}, but that's not this email. They'll add their name when they sign in.</span></>
                  ) : null}
                </td>
                <td style={cell}>{[c.city, c.state].filter(Boolean).join(", ")}</td>
                <td style={cell}>{c.lastOrder ? when(c.lastOrder) : ""}</td>
                <td style={cell}>{c.why}</td>
                <td style={{ ...cell, color: c.missing.length ? "#a13a2a" : "#56645a" }}>{c.missing.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

let openConfirm = null;
function askFirst(text, yes) {
  return new Promise((resolve) => (openConfirm ? openConfirm({ text, yes, resolve }) : resolve(window.confirm(text))));
}

function ConfirmHost() {
  const [q, setQ] = useState(null);
  useEffect(() => {
    openConfirm = setQ;
    return () => {
      openConfirm = null;
    };
  }, []);
  if (!q) return null;
  const done = (v) => {
    q.resolve(v);
    setQ(null);
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 }} onClick={() => done(false)}>
      <div role="dialog" aria-modal="true" style={{ background: "#fff", borderRadius: 10, padding: 22, maxWidth: 440, width: "100%" }} onClick={(e) => e.stopPropagation()}>
        <p style={{ margin: "0 0 18px", fontSize: 16, lineHeight: 1.45 }}>{q.text}</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button style={S.no} onClick={() => done(false)}>Cancel</button>
          <button style={S.yes} onClick={() => done(true)} autoFocus>{q.yes || "OK"}</button>
        </div>
      </div>
    </div>
  );
}

function ClubOrders({ club }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    axios
      .get(`${API_ROOT}/portal/admin/club/${club.id}/orders`)
      .then((r) => setData(r.data))
      .catch((e) => setErr((e.response && e.response.data && e.response.data.error) || "Couldn't load their orders."));
  }, [club.id]);
  if (err) return <p style={{ ...S.meta, color: "#a13a2a" }}>{err}</p>;
  if (!data) return <p style={S.meta}>Loading their orders</p>;
  const all = [...data.open, ...data.past];
  if (!all.length) return <p style={S.meta}>No orders matched to this club. Check that the name in Production Orders matches the Studio name above.</p>;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10, marginTop: 10 }}>
      {all.map((o) => (
        <div key={o.number} style={{ border: "1px solid #e6e6e3", borderRadius: 8, padding: 8, fontSize: 13 }}>
          <div style={{ aspectRatio: "1", background: "#f4f4f2", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 6 }}>
            {o.imageUrl ? <img src={o.imageUrl} alt={o.design} style={{ width: "100%", height: "100%", objectFit: "contain" }} loading="lazy" /> : <span style={S.meta}>No 3D picture</span>}
          </div>
          <b>{o.design || o.product}</b>
          <div style={S.meta}>
            #{o.number}, {o.quantity} {o.product}
          </div>
          <div style={S.meta}>{o.status === "shipped" ? `Shipped ${o.shipDate ? when(o.shipDate) : ""}` : o.status === "ordered" ? "Ordered" : "In production"}</div>
        </div>
      ))}
    </div>
  );
}

function ClubDesigns({ club }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    axios
      .get(`${API_ROOT}/portal/admin/club/${club.id}/designs`)
      .then((r) => setData(r.data.designs))
      .catch((e) => setErr((e.response && e.response.data && e.response.data.error) || "Couldn't load their designs."));
  }, [club.id]);
  if (err) return <p style={{ ...S.meta, color: "#a13a2a" }}>{err}</p>;
  if (!data) return <p style={S.meta}>Loading their designs</p>;
  if (!data.length) return <p style={S.meta}>No designs sent to this club yet.</p>;
  return (
    <>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10, marginTop: 10 }}>
      {data.map((d) => (
        <div key={d.number} style={{ border: "1px solid #e6e6e3", borderRadius: 8, padding: 8, fontSize: 13 }}>
          <div style={{ aspectRatio: "1", background: "#f4f4f2", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 6 }}>
            {d.thumbUrl ? <img src={d.thumbUrl} alt={d.number} style={{ width: "100%", height: "100%", objectFit: "contain" }} loading="lazy" /> : null}
          </div>
          <b>{d.number}</b>
          <div style={{ ...S.meta, color: d.opens ? "#2f6b3a" : "#a13a2a" }}>
            {d.opens ? `Opened ${d.opens} ${d.opens === 1 ? "time" : "times"}` : "Not opened yet"}
          </div>
          {d.opens && d.opensThisVersion !== d.opens ? <div style={S.meta}>{d.opensThisVersion} since your last update</div> : null}
          {d.lastOpened ? (
            <div style={S.meta}>
              Last {whenTime(d.lastOpened)}
              {d.lastBy ? ` by ${d.lastBy}` : ""}
            </div>
          ) : null}
          {d.people && d.people.length > 1 ? <div style={S.meta}>Seen by {d.people.join(", ")}</div> : null}
        </div>
      ))}
    </div>
  
    </>
  );
}

const DESIGN_STATUS = {
  waiting: ["Waiting on them", "#7a6a1f"],
  changes: ["They asked for changes", "#a13a2a"],
  updated: ["Updated, waiting on them", "#7a6a1f"],
  approved: ["Approved, enter the order", "#2f6b3a"],
  account: ["Approved, waiting on their shipping and billing", "#7a6a1f"],
};

function AddPerson({ clubId, onAdded }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ firstName: "", lastName: "", email: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button style={{ ...S.no, padding: "4px 10px" }} onClick={(e) => { e.preventDefault(); setOpen(true); }}>
        Add person
      </button>
    );
  const input = (k, label, type = "text") => (
    <input
      type={type}
      placeholder={label}
      aria-label={label}
      value={f[k]}
      onChange={(e) => setF((s) => ({ ...s, [k]: e.target.value }))}
      style={{ padding: "6px 8px", border: "1px solid #ccd3c9", borderRadius: 6, fontSize: 14, minWidth: 0, flex: 1 }}
    />
  );
  return (
    <form
      onClick={(e) => e.stopPropagation()}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr("");
        try {
          const r = await axios.post(`${API_ROOT}/portal/admin/club/person`, { clubId, ...f });
          setOpen(false);
          setF({ firstName: "", lastName: "", email: "" });
          onAdded && onAdded(r.data.club);
        } catch (x) {
          setErr((x.response && x.response.data && x.response.data.error) || "Couldn't add them.");
        }
        setBusy(false);
      }}
      style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}
    >
      {input("firstName", "First name")}
      {input("lastName", "Last name")}
      {input("email", "Email", "email")}
      <button style={{ ...S.no, padding: "4px 10px" }} disabled={busy}>
        {busy ? "Adding" : "Add"}
      </button>
      <span style={{ ...S.meta, width: "100%" }}>No email goes out. They get in when you send them their link.</span>
      {err ? <span style={{ ...S.meta, color: "#a13a2a", width: "100%" }}>{err}</span> : null}
    </form>
  );
}

function OpenDesigns() {
  const [data, setData] = useState(null);
  const [remind, setRemind] = useState(null);   // { design } while the reminder email is open
  const [err, setErr] = useState("");
  const [show, setShow] = useState("all");
  const [gone, setGone] = useState(null);   // the design just taken off the list, for Undo
  // take a design off this list (a test, a club that went quiet): nothing else changes, and Undo puts it back
  const hide = (d, back) => axios[back ? "delete" : "post"](`${API_ROOT}/portal/admin/design/${encodeURIComponent(d.number)}/hide`)
    .then(() => { setGone(back ? null : d); setData((p) => (back ? [d, ...p].sort((a, b) => (b.sent || "").localeCompare(a.sent || "")) : p.filter((x) => x.number !== d.number))); })
    .catch(() => setErr("Couldn't change the list. Try again."));
  const reload = () =>
    axios
      .get(`${API_ROOT}/portal/admin/open-designs`)
      .then((r) => setData(r.data.designs))
      .catch((e) => setErr((e.response && e.response.data && e.response.data.error) || "Couldn't load the designs."));
  useEffect(() => {
    reload();
  }, []);
  if (err) return <p style={{ ...S.meta, color: "#a13a2a" }}>{err}</p>;
  if (!data) return <p style={S.empty}>Loading designs</p>;

  // a green ring on the card: the club opened it today (your own day, not counting JR & Co. logins)
  const openedToday = (d) => { if (!d.lastOpened) return false; const t = new Date(d.lastOpened), n = new Date();
    return t.getFullYear() === n.getFullYear() && t.getMonth() === n.getMonth() && t.getDate() === n.getDate(); };
  const shown = data.filter((d) => show === "all" || (show === "none" ? !d.club : show === "remind" ? !!d.remind : show === "unopened" ? d.club && !d.opensSinceSaved : show === "approved" ? d.status === "approved" || d.status === "account" : d.status === show));
  const pick = (key, label) => (
    <button style={{ ...S.tab(show === key), padding: "4px 10px", fontSize: 13 }} onClick={() => setShow(key)}>
      {label}
    </button>
  );
  return (
    <>
      <p style={S.meta}>
        {data.length} designs sent and not ordered yet, newest first.
      </p>
      {gone ? (
        <p style={{ ...S.meta, color: "#333" }}>
          Took {gone.number} ({gone.club ? gone.club.name : gone.company || "no company"}) off the list.{" "}
          <button style={{ border: 0, background: "none", color: "#2f5d9a", textDecoration: "underline", cursor: "pointer", padding: 0, font: "inherit" }}
            onClick={() => hide(gone, true)}>Undo</button>
        </p>
      ) : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "8px 0 12px" }}>
        {pick("all", "All")}
        {pick("approved", "Approved")}
        {pick("changes", "Changes asked")}
        {pick("unopened", "Not opened since saved")}
        {pick("remind", "Needs a reminder")}
      </div>
      {!shown.length ? <p style={S.empty}>Nothing here.</p> : null}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 10 }}>
        {shown.map((d) => {
          const [label, color] = DESIGN_STATUS[d.status] || DESIGN_STATUS.waiting;
          return (
            <div key={d.number} title={openedToday(d) ? "They opened it today" : undefined}
              style={{ border: openedToday(d) ? "2px solid #2f9e44" : "1px solid #e6e6e3", boxShadow: openedToday(d) ? "0 0 0 3px rgba(47,158,68,.18)" : "none",
                borderRadius: 8, padding: openedToday(d) ? 7 : 8, fontSize: 13, background: "#fff", position: "relative" }}>
              <button title="Take it off this list (ordered, or a test). Their portal and the session don't change, and Undo puts it back."
                aria-label={`Take ${d.number} off the list`} onClick={() => hide(d)}
                style={{ position: "absolute", top: 4, right: 4, zIndex: 1, width: 26, height: 26, borderRadius: 13, border: "1px solid #ddd", background: "rgba(255,255,255,.92)", color: "#555", fontSize: 15, lineHeight: "22px", cursor: "pointer", padding: 0 }}>✕</button>
              <a
                href={`/headcover-studio?design=${encodeURIComponent(d.number)}`}
                title="Open in the Headcover Studio"
                style={{ aspectRatio: "1", background: "#f4f4f2", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 6 }}
              >
                {d.thumbUrl ? <img src={d.thumbUrl} alt={d.number} style={{ width: "100%", height: "100%", objectFit: "contain" }} loading="lazy" /> : null}
              </a>
              <b>{d.club ? d.club.name : d.company || "No company"}</b>
              <div style={S.meta}>
                {d.number}, {d.count} {d.count === 1 ? "design" : "designs"}, last saved {whenTime(d.sent)}
              </div>
              {d.club ? (
                <>
                  <div style={{ ...S.meta, color, fontWeight: 600 }}>{label}</div>
                  {/* since the last save: the version they're looking at now */}
                  <div style={{ ...S.meta, fontWeight: 600, color: d.opensSinceSaved ? "#2f6b3a" : "#a13a2a" }}>
                    {d.opensSinceSaved
                      ? `Opened since your last save (${d.opensSinceSaved} ${d.opensSinceSaved === 1 ? "time" : "times"})`
                      : d.opens ? "Not opened since your last save" : "Not opened yet"}
                  </div>
                  {d.log && d.log.length ? (   // the last few things that happened, newest first
                    <div style={{ marginTop: 6, borderTop: "1px solid #eee", paddingTop: 5 }}>
                      {d.log.map((e, k) => (
                        <div key={k} style={{ display: "flex", gap: 6, fontSize: 12, lineHeight: 1.35, color: k ? "#777" : "#333", marginBottom: 2 }}>
                          <span style={{ flex: "0 0 auto", width: 7, height: 7, borderRadius: 7, marginTop: 5, background: k ? "#ccc" : "#2f6b3a" }} />
                          <span>
                            {e.text}
                            <span style={{ color: "#999" }}>, {whenTime(e.at)}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : d.opens ? (
                    <div style={S.meta}>
                      Last opened {whenTime(d.lastOpened)}{d.lastBy ? ` by ${d.lastBy}` : ""}
                      {d.opens !== d.opensSinceSaved ? `, ${d.opens} ${d.opens === 1 ? "time" : "times"} in all` : ""}
                    </div>
                  ) : null}
                  {d.remind ? (
                    <div style={{ marginTop: 6 }}>
                      <div style={{ ...S.meta, color: "#9a5a00", fontWeight: 600 }}>
                        {d.remind === "unopened" ? "Not opened in 5 days" : "No answer in 5 days"}
                      </div>
                      <button style={{ ...S.yes, padding: "5px 10px", fontSize: 13, marginTop: 4 }} onClick={() => setRemind(d)}>
                        Send reminder
                      </button>
                    </div>
                  ) : d.remindAny ? (   // any time it's waiting on them, not only after a week
                    <div style={{ marginTop: 6 }}>
                      {d.lastReminded ? <div style={S.meta}>Reminder sent {whenTime(d.lastReminded)}</div> : null}
                      <button style={{ ...S.no, padding: "4px 10px", fontSize: 13, marginTop: 4 }} onClick={() => setRemind({ ...d, remind: d.remindAny })}>
                        Send reminder
                      </button>
                    </div>
                  ) : d.lastReminded ? <div style={S.meta}>Reminder sent {whenTime(d.lastReminded)}</div> : null}
                  {!d.club.people ? <div style={{ ...S.meta, color: "#7a6a1f" }}>No one has signed in yet.</div> : null}
                  {d.club.needsAccount && d.status !== "account" ? <div style={S.meta}>New customer. They fill in shipping, billing and tax when they approve.</div> : null}
                </>
              ) : (
                <div style={S.meta}>A test, so it stays out of the portal.</div>
              )}
              <button title="Take it off this list. The session, their portal and orders don't change."
                style={{ marginTop: 6, border: 0, background: "none", color: "#999", fontSize: 12, cursor: "pointer", padding: 0 }}
                onClick={() => hide(d)}>Remove from list</button>
            </div>
          );
        })}
      </div>
      {remind ? <ReminderEmail design={remind} onClose={(sent) => { setRemind(null); if (sent) reload(); }} /> : null}
    </>
  );
}

/* Put a design's pages (A, B, C...) in the order the club sees them in their portal: drag a card, or use the arrows.
   Opened from inside a Headcover Studio session ("Arrange for the club"). */
export function ArrangeDesigns({ clubId, clubName, number, onClose }) {
  const [pages, setPages] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(null);
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    axios
      .get(`${API_ROOT}/portal/admin/club/${clubId}/design/${encodeURIComponent(number)}/pages`)
      .then((r) => setPages(r.data.pages))
      .catch((e) => setErr((e.response && e.response.data && e.response.data.error) || "Couldn't load the designs."));
  }, [clubId, number]);
  const move = (from, to) => {
    if (to < 0 || to >= pages.length || from === to) return;
    const next = [...pages]; const [x] = next.splice(from, 1); next.splice(to, 0, x);
    setPages(next); setMoved(true);
  };
  const save = async () => {
    setBusy(true); setErr("");
    try {
      await axios.post(`${API_ROOT}/portal/admin/club/${clubId}/design/${encodeURIComponent(number)}/pages`, { letters: pages.map((p) => p.letter) });
      onClose(true);
    } catch (e) {
      setBusy(false);
      setErr((e.response && e.response.data && e.response.data.error) || "That didn't save. Try again.");
    }
  };
  const box = { position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 };
  const card = { background: "#fff", borderRadius: 10, padding: 18, width: "min(900px, 100%)", maxHeight: "90vh", overflow: "auto" };
  const arrow = { border: "1px solid #ccc", background: "#fff", borderRadius: 6, padding: "2px 8px", cursor: "pointer", fontSize: 14 };
  return (
    <div style={box} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(false); }}>
      <div style={card}>
        <h3 style={{ margin: "0 0 4px" }}>Arrange designs</h3>
        <div style={S.meta}>{clubName}, {number}. Drag a design to where you want it. This is the order {clubName} sees in their portal.</div>
        {!pages && !err ? <p style={S.meta}>Loading the designs</p> : null}
        {pages ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10, marginTop: 12 }}>
            {pages.map((p, i) => (
              <div key={p.letter} draggable onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (drag != null) move(drag, i); setDrag(null); }}
                style={{ border: drag === i ? "2px dashed #1f3a2e" : "1px solid #e6e6e3", borderRadius: 8, padding: 8, fontSize: 13, cursor: "grab", background: "#fff" }}>
                <div style={{ aspectRatio: "3 / 2", background: "#f4f4f2", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 6 }}>
                  {p.picUrl ? <img src={p.picUrl} alt={p.name} draggable={false} style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : null}
                </div>
                <b>{i + 1}. {p.name || `Design ${p.letter}`}</b>
                <div style={S.meta}>{p.letter}{p.product ? `, ${p.product}` : ""}</div>
                <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                  <button style={arrow} disabled={i === 0} onClick={() => move(i, 0)} title="Move to the front">⇤</button>
                  <button style={arrow} disabled={i === 0} onClick={() => move(i, i - 1)} title="Move earlier">←</button>
                  <button style={arrow} disabled={i === pages.length - 1} onClick={() => move(i, i + 1)} title="Move later">→</button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {err ? <p style={{ ...S.meta, color: "#a13a2a" }}>{err}</p> : null}
        <div style={{ ...S.row, marginTop: 14 }}>
          {pages ? <button style={S.yes} disabled={busy || !moved} onClick={save}>{busy ? "Saving" : "Save order"}</button> : null}
          <button style={{ ...S.no, borderColor: "#bbb", color: "#444" }} disabled={busy} onClick={() => onClose(false)}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/* The reminder email for a design they haven't opened or answered: the right draft (never opened, or opened and
   quiet), editable, to whoever is ticked. {first} becomes each person's first name. Goes from the portal, signed to match the sending address. */
function ReminderEmail({ design, onClose }) {
  const [draft, setDraft] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    axios
      .get(`${API_ROOT}/portal/admin/reminder-draft`, { params: { clubId: design.club.id, designNo: design.number, kind: design.remind } })
      .then((r) => setDraft(r.data))
      .catch((e) => setErr((e.response && e.response.data && e.response.data.error) || "Couldn't load the email."));
  }, [design]);
  const send = async (sample) => {
    setBusy(sample ? "Sending you a sample" : "Sending"); setErr(""); setNote("");
    try {
      const r = await axios.post(`${API_ROOT}/portal/admin/send-reminder`, {
        clubId: design.club.id, designNo: design.number, kind: draft.kind, sample,
        memberIds: draft.people.filter((x) => x.checked).map((x) => x.id), subject: draft.subject, body: draft.body,
      });
      if (sample) { setNote(`Sample sent to ${r.data.sent.join(", ")}.`); setBusy(""); }
      else onClose(true);
    } catch (e) {
      setBusy("");
      setErr((e.response && e.response.data && e.response.data.error) || "That didn't send. Try again.");
    }
  };
  const box = { position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 };
  const card = { background: "#fff", borderRadius: 10, padding: 18, width: "min(620px, 100%)", maxHeight: "90vh", overflow: "auto" };
  const input = { width: "100%", boxSizing: "border-box", padding: 8, border: "1px solid #ccc", borderRadius: 6, fontSize: 14, fontFamily: "inherit" };
  return (
    <div style={box} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(false); }}>
      <div style={card}>
        <h3 style={{ margin: "0 0 4px" }}>{design.remind === "unopened" ? "They haven't opened it" : "They haven't answered"}</h3>
        <div style={S.meta}>{design.club.name}, {design.number}</div>
        {!draft && !err ? <p style={S.meta}>Loading the email</p> : null}
        {draft ? (
          <>
            {!draft.people.length ? <p style={{ ...S.meta, color: "#a13a2a" }}>Nobody at {draft.club.name} has a login yet, so there's no one to email.</p> : (
              <div style={{ margin: "12px 0" }}>
                <div style={{ ...S.meta, fontWeight: 600 }}>Send to</div>
                {draft.people.map((x) => (
                  <label key={x.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, margin: "4px 0" }}>
                    <input type="checkbox" checked={x.checked} disabled={!!busy}
                      onChange={(e) => setDraft((d) => ({ ...d, people: d.people.map((q) => (q.id === x.id ? { ...q, checked: e.target.checked } : q)) }))} />
                    <span><b>{x.name || x.email}</b>{x.name ? ` ${x.email}` : ""}{!x.signedIn ? " (hasn't signed in yet)" : ""}</span>
                  </label>
                ))}
              </div>
            )}
            <div style={{ ...S.meta, fontWeight: 600 }}>Subject</div>
            <input style={input} value={draft.subject} disabled={!!busy} onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))} />
            <div style={{ ...S.meta, fontWeight: 600, marginTop: 10 }}>Message</div>
            <textarea style={{ ...input, minHeight: 220, lineHeight: 1.45 }} value={draft.body} disabled={!!busy}
              onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))} />
            <div style={S.meta}>{"{first}"} becomes each person's first name. A "See your designs" button goes under it, then this signature{draft.from ? ` (sent from ${draft.from})` : ""}:</div>
            {draft.signature ? (
              <div style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.45, color: "#444", background: "#f6f6f4", border: "1px solid #e2e2de", borderRadius: 6, padding: 10, marginTop: 6 }}>
                {draft.signature.split("\n\n")[0]}
                {"\n\n"}
                {draft.signature.split("\n\n").slice(1).join("\n\n").split("\n").map((l) => l.split(": ")[0]).join("\n")}
              </div>
            ) : null}
          </>
        ) : null}
        {err ? <p style={{ ...S.meta, color: "#a13a2a" }}>{err}</p> : null}
        {note ? <p style={{ ...S.meta, color: "#2f6b3a" }}>{note}</p> : null}
        <div style={{ ...S.row, marginTop: 12 }}>
          {draft && draft.people.some((x) => x.checked) ? (
            <button style={S.yes} disabled={!!busy} onClick={() => send(false)}>
              {busy === "Sending" ? "Sending" : `Send to ${draft.people.filter((x) => x.checked).length}`}
            </button>
          ) : null}
          {draft ? <button style={{ ...S.no, borderColor: "#1f3a2e", color: "#1f3a2e" }} disabled={!!busy} onClick={() => send(true)}>Email me a sample</button> : null}
          <button style={{ ...S.no, borderColor: "#bbb", color: "#444" }} disabled={!!busy} onClick={() => onClose(false)}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function whenTime(s) {
  const t = new Date(s);
  if (isNaN(t)) return "";
  return t.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function Clubs({ clubs, onRemove, onSaved }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  if (!clubs.length) return <p style={S.empty}>No clubs yet. They'll show here as soon as someone signs up.</p>;
  const shown = clubs.filter((c) => !q || `${c.name} ${(c.people || []).map((p) => p.email).join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <p style={S.meta}>
        Past orders show in 3D only. <a href="/headcover-studio?make3d=all">Make 3D pictures for every club's orders</a> (runs in the Headcover Studio on this computer).
      </p>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Find a club or email"
        aria-label="Find a club or email"
        style={{ width: "100%", padding: "10px 12px", border: "1px solid #ccd3c9", borderRadius: 8, fontSize: 15, marginBottom: 12, boxSizing: "border-box" }}
      />
      {shown.map((c) => (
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
      {c.status === "approved" ? <ClubRep club={c} /> : null}
      {c.status === "approved" ? <AddPerson clubId={c.id} onAdded={() => onSaved()} /> : null}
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
      {c.status === "approved" ? (
        <div style={{ marginTop: 10 }}>
          <button style={{ ...S.no, padding: "4px 10px" }} onClick={() => setOpen(open === c.id ? null : c.id)}>
            {open === c.id ? "Hide orders" : "See their orders"}
          </button>{" "}
          <button style={{ ...S.no, padding: "4px 10px" }} onClick={() => setOpen(open === `d${c.id}` ? null : `d${c.id}`)}>
            {open === `d${c.id}` ? "Hide designs" : "Designs sent"}
          </button>{" "}
          {!c.showFlats ? (
            <a style={{ ...S.no, padding: "4px 10px", textDecoration: "none", display: "inline-block" }} href={`/headcover-studio?make3d=${c.id}`}>
              Make 3D pictures
            </a>
          ) : null}{" "}
          <label style={{ ...S.meta, display: "inline-flex", alignItems: "center", gap: 6, marginLeft: 6 }}>
            <input
              type="checkbox"
              checked={!!c.showFlats}
              onChange={async (e) => {
                const r = await axios.post(`${API_ROOT}/portal/admin/club/show-flats`, { clubId: c.id, on: e.target.checked });
                onSaved(r.data.club);
              }}
            />
            Show flats (their own patterns)
          </label>

          <button
            style={{ ...S.no, padding: "4px 10px" }}
            onClick={async () => {
              const tab = window.open("", "_blank");
              try {
                const r = await axios.post(`${API_ROOT}/portal/admin/club/${c.id}/preview`);
                if (tab) tab.location.href = r.data.url;
                else window.location.href = r.data.url;
              } catch (e) {
                if (tab) tab.close();
              }
            }}
          >
            Preview their portal
          </button>{" "}
          <button
            style={{ ...S.no, padding: "4px 10px" }}
            title="Opens their portal signed in as a JR & Co. test person. Unlike a preview, what you submit goes through for real (your Inbox and email)."
            onClick={async () => {
              const tab = window.open("", "_blank");
              try {
                const r = await axios.post(`${API_ROOT}/portal/admin/club/${c.id}/test`);
                if (tab) tab.location.href = r.data.url;
                else window.location.href = r.data.url;
              } catch (e) {
                if (tab) tab.close();
              }
            }}
          >
            Test as this customer
          </button>
          {open === c.id ? <ClubOrders club={c} /> : null}
          {open === `d${c.id}` ? <ClubDesigns club={c} /> : null}
        </div>
      ) : null}
    </div>
      ))}
    </>
  );
}

/* The club's sales rep: the Directory's Sales Rep column (or the portal's, for a club not in the Directory yet). */
function ClubRep({ club }) {
  const name = club.studio_name || club.name;
  const [info, setInfo] = useState(null);
  const [state, setState] = useState("");
  const [seen, setSeen] = useState(false);
  const ref = React.useRef(null);
  useEffect(() => {   // only ask the server once the card is on screen (there are 100+ clubs)
    const el = ref.current;
    if (!el || seen) return undefined;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return undefined; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen) return;
    axios.get(`${API_ROOT}/portal/admin/club-rep`, { params: { club: name } })
      .then((r) => setInfo({ rep: r.data.rep || "", reps: r.data.reps || [] }))
      .catch(() => setInfo({ rep: "", reps: [] }));
  }, [name, seen]);
  if (!info) return <span ref={ref} />;
  async function pick(rep) {
    if (!rep) return;
    setState("Saving");
    try {
      const r = await axios.post(`${API_ROOT}/portal/admin/club-rep`, { club: name, rep });
      setInfo({ ...info, rep: r.data.rep || rep });
      setState("Saved");
    } catch (e) {
      setState((e.response && e.response.data && e.response.data.error) || "Didn't save. Try again.");
    }
  }
  return (
    <p style={{ ...S.meta, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      Sales rep:
      <select value={info.rep} onChange={(e) => pick(e.target.value)} style={{ padding: "6px 8px", border: "1px solid #999", font: "inherit" }}>
        <option value="">None</option>
        {info.reps.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <span>{state}</span>
    </p>
  );
}

/* Sales reps: who they are, the address they sign in with, and a read only look at exactly what they see. */
function SalesReps() {
  const [reps, setReps] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await axios.get(`${API_ROOT}/sales-reps/emails`);
      setReps(r.data.reps || []);
      setError("");
    } catch (e) {
      setError((e.response && e.response.data && e.response.data.error) || "Couldn't load the reps.");
      setReps([]);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (reps === null) return <p style={S.empty}>Loading…</p>;
  return (
    <>
      <p style={S.meta}>
        Reps sign in at jrclientportal.com with the email below, and get CC'd on their customers' design emails.
        Their customers come from the Sales Rep column in the Directory.
      </p>
      {error ? <p style={{ color: "#a13a2a", fontWeight: 600 }}>{error}</p> : null}
      {reps.length ? reps.map((r) => <RepCard key={r.name} rep={r} onSaved={load} />) : <p style={S.empty}>No reps on the Sales Rep tab.</p>}
    </>
  );
}

function RepCard({ rep, onSaved }) {
  const [addr, setAddr] = useState(rep.email || "");
  const [state, setState] = useState("");
  async function save() {
    setState("Saving");
    try {
      await axios.post(`${API_ROOT}/sales-reps/emails`, { name: rep.name, email: addr });
      setState("Saved");
      onSaved();
    } catch (e) {
      setState((e.response && e.response.data && e.response.data.error) || "Didn't save. Try again.");
    }
  }
  async function preview() {
    const tab = window.open("", "_blank");
    try {
      const r = await axios.post(`${API_ROOT}/portal/admin/rep-preview`, { name: rep.name });
      if (tab) tab.location.href = r.data.url;
      else window.location.href = r.data.url;
    } catch (e) {
      if (tab) tab.close();
      setState((e.response && e.response.data && e.response.data.error) || "Couldn't open the preview.");
    }
  }
  return (
    <div style={S.card}>
      <p style={S.name}>{rep.name}</p>
      <p style={S.meta}>{rep.customers ? `${rep.customers} customer${rep.customers === 1 ? "" : "s"}` : "No customers yet"}</p>
      <p style={{ ...S.meta, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        Sign in email:
        <input value={addr} onChange={(e) => { setAddr(e.target.value); setState(""); }} style={{ padding: "6px 8px", border: "1px solid #999", minWidth: 260, font: "inherit" }} />
        <button style={{ ...S.yes, padding: "6px 12px" }} onClick={save} disabled={addr.trim().toLowerCase() === (rep.email || "")}>Save</button>
        <span>{state}</span>
      </p>
      <div style={S.row}>
        <button style={{ ...S.no, padding: "4px 10px" }} onClick={preview}>Preview their portal</button>
      </div>
    </div>
  );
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
    if (!(await askFirst(`Remove ${personName(p)}? They lose portal access right away. Their club keeps its history.`, "Remove"))) return;
    await axios.post(`${API_ROOT}/portal/admin/member/remove`, { memberId: p.id });
    load();
  }

  return (
    <div style={S.page}>
      <ConfirmHost />
      <h1 style={S.h1}>Client Portal</h1>
      <p style={S.sub}>
        Customers sign in at <a href="https://jrclientportal.com">jrclientportal.com</a>. Approvals also arrive by email with one tap buttons.
      </p>
      <div style={S.tabs}>
        <button style={S.tab(tab === "inbox")} onClick={() => setTab("inbox")}>
          Inbox{alerts && alerts.length ? ` (${alerts.length})` : ""}
        </button>
        <button style={S.tab(tab === "designs")} onClick={() => setTab("designs")}>
          Open designs
        </button>
        <button style={S.tab(tab === "clubs")} onClick={() => setTab("clubs")}>
          Clubs ({clubs.length})
        </button>
        <button style={S.tab(tab === "reps")} onClick={() => setTab("reps")}>
          Sales reps
        </button>
        <button style={S.tab(tab === "import")} onClick={() => setTab("import")}>
          Import customers
        </button>
      </div>
      {error ? <p style={{ color: "#a13a2a", fontWeight: 600 }}>{error}</p> : null}
      {tab === "reps" ? <SalesReps /> : tab === "import" ? <ImportCustomers onDone={load} /> : tab === "designs" ? <OpenDesigns /> : tab === "inbox" ? (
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
