import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";
import { cachedLibrary, cachedLogoUrl, downloadLibrary, libraryMeta, matchLocal } from "./showLibrary";

/* PGA Show badge scanner: snap a badge, see who it is and their club's logo, rate the lead, save.
   Every scan lands in the "PGA Show Leads" tab. With no signal, scans wait on this device and
   send themselves when it's back. */

const leadsApi = (p) => `${API_ROOT}/show-leads${p}`;
const logosApi = (p) => `${API_ROOT}/club-logos${p}`;
const QUEUE_KEY = "ms.showLeadQueue";
const SCANNER_KEY = "ms.showScannedBy";
const INTERESTS = ["Headcovers", "Needlepoint belts", "Towels", "Accessories", "Custom art"];
const BLANK = { first: "", last: "", title: "", company: "", city: "", state: "", email: "", phone: "", badge_id: "", badge_type: "" };

const C = { green: "#1f3a2e", ink: "#17211b", soft: "#56645a", line: "#d7ddd3", bone: "#f6f4ee", red: "#a13a2a" };
const S = {
  page: { maxWidth: 560, margin: "0 auto", padding: "16px 16px 80px", fontFamily: "system-ui, sans-serif", color: C.ink },
  top: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 },
  h1: { fontSize: 22, margin: 0 },
  scan: { width: "100%", padding: "22px 16px", fontSize: 20, fontWeight: 800, borderRadius: 14, border: 0, background: C.green, color: "#fff", cursor: "pointer" },
  card: { background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, marginTop: 14 },
  logoBox: { height: 150, borderRadius: 10, background: C.bone, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 10 },
  logo: { maxWidth: "85%", maxHeight: 136, objectFit: "contain" },
  who: { fontSize: 22, fontWeight: 800, margin: "4px 0 0" },
  meta: { color: C.soft, fontSize: 15, margin: "2px 0" },
  chip: (on, bg) => ({ padding: "9px 13px", borderRadius: 999, border: `1.5px solid ${C.green}`, background: on ? bg || C.green : "#fff", color: on ? "#fff" : C.green, fontWeight: 700, fontSize: 14, cursor: "pointer" }),
  row: { display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" },
  label: { fontSize: 12.5, fontWeight: 700, color: C.soft, margin: "10px 0 4px", textTransform: "uppercase", letterSpacing: ".04em" },
  input: { width: "100%", boxSizing: "border-box", padding: "10px 11px", borderRadius: 8, border: `1.5px solid #c9d1c5`, fontSize: 16 },
  two: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 },
  save: { width: "100%", padding: "16px", fontSize: 18, fontWeight: 800, borderRadius: 12, border: 0, background: C.green, color: "#fff", marginTop: 14, cursor: "pointer" },
  ghost: { padding: "8px 12px", borderRadius: 8, border: `1.5px solid ${C.green}`, background: "#fff", color: C.green, fontWeight: 700, cursor: "pointer" },
  tag: (bg, fg) => ({ display: "inline-block", fontSize: 12, fontWeight: 800, padding: "3px 9px", borderRadius: 99, background: bg, color: fg, marginRight: 6 }),
  note: { fontSize: 14, color: C.soft, margin: "8px 0 0" },
  warn: { fontSize: 14, color: C.red, margin: "8px 0 0" },
  list: { marginTop: 22 },
  item: { display: "flex", justifyContent: "space-between", gap: 8, padding: "10px 0", borderBottom: `1px solid ${C.line}`, fontSize: 15 },
};
const HEAT = { Hot: "#a13a2a", Warm: "#b7791f", Cold: "#4a6a8a" };

function readQueue() {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
  } catch (_) {
    return [];
  }
}
function writeQueue(q) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  } catch (_) {
    // Storage full: drop photos from the oldest waiting scans so the details still keep.
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(q.map((x, i) => (i < q.length - 3 ? { ...x, photo: "" } : x))));
    } catch (__) {}
  }
}

/* Phones take huge photos; a 1400px JPEG reads just as well and sends fast on show wifi. */
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = reject;
    img.src = url;
  });
}

function dataUrlToBlob(d) {
  const [head, b64] = d.split(",");
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: (head.match(/data:(.*?);/) || [])[1] || "image/jpeg" });
}

function newId() {
  return Math.random().toString(16).slice(2, 14);
}

async function sendBadge(leadId, dataUrl) {
  const fd = new FormData();
  fd.append("lead_id", leadId);
  fd.append("photo", dataUrlToBlob(dataUrl), "badge.jpg");
  const r = await axios.post(leadsApi("/read-badge"), fd, { withCredentials: true, timeout: 60000 });
  return r.data;
}

function ClubLogo({ club }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!club || !club.logo_url) return setSrc("");
    let made = "";
    let alive = true;
    (async () => {
      // On-device copy first (works with no signal), then the server.
      made = await cachedLogoUrl(club.domain);
      if (!made) {
        try {
          const r = await axios.get(API_ROOT + club.logo_url.replace(/^\/api/, ""), { responseType: "blob", withCredentials: true });
          made = URL.createObjectURL(r.data);
        } catch (_) {}
      }
      if (alive && made) setSrc(made);
    })();
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [club]);
  return (
    <div style={S.logoBox}>
      {src ? <img src={src} alt="" style={S.logo} /> : <span style={{ color: C.soft }}>{club === undefined ? "Finding their logo…" : "No logo found"}</span>}
    </div>
  );
}

export default function BadgeScanner() {
  const [lead, setLead] = useState(null); // the scan being worked on
  const [form, setForm] = useState(BLANK);
  const [club, setClub] = useState(undefined);
  const [contact, setContact] = useState(null);
  const [interest, setInterest] = useState("");
  const [wants, setWants] = useState([]);
  const [notes, setNotes] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState("");
  const [queue, setQueue] = useState(readQueue());
  const [recent, setRecent] = useState([]);
  const [scannedBy, setScannedBy] = useState(() => {
    try {
      return localStorage.getItem(SCANNER_KEY) || "";
    } catch (_) {
      return "";
    }
  });
  const [libRows, setLibRows] = useState([]);
  const [libMeta, setLibMeta] = useState(libraryMeta());
  const [libProgress, setLibProgress] = useState("");
  const camera = useRef(null);
  const syncing = useRef(false);

  const loadRecent = useCallback(async () => {
    try {
      const r = await axios.get(leadsApi("/list"), { withCredentials: true });
      setRecent(r.data.leads || []);
    } catch (_) {}
  }, []);

  const findClub = useCallback(async (company, email) => {
    if (!company) return setClub(null);
    const local = matchLocal(libRows, company, email);
    if (local) return setClub(local); // instant, and works with no signal
    if (!navigator.onLine) return setClub(null);
    setClub(undefined);
    try {
      const r = await axios.post(logosApi("/lookup"), { club: company, email }, { withCredentials: true, timeout: 30000 });
      setClub(r.data.club || null);
    } catch (_) {
      setClub(null);
    }
  }, [libRows]);

  // Keep the logo library on this device: load what's here, refresh it when it's over 6 hours old.
  const refreshLibrary = useCallback(async (force) => {
    const meta = libraryMeta();
    if (!navigator.onLine || (!force && meta && Date.now() - meta.at < 6 * 3600 * 1000)) return;
    setLibProgress("Updating logos on this device…");
    try {
      const m = await downloadLibrary((d, t) => setLibProgress(`Saving logos to this device… ${d} of ${t}`));
      setLibMeta(m);
      setLibRows(await cachedLibrary());
    } catch (_) {}
    setLibProgress("");
  }, []);

  useEffect(() => {
    cachedLibrary().then(setLibRows);
    refreshLibrary(false);
  }, [refreshLibrary]);

  const reset = () => {
    setLead(null);
    setForm(BLANK);
    setClub(undefined);
    setContact(null);
    setInterest("");
    setWants([]);
    setNotes("");
    setFollowUp("");
    setMessage("");
  };

  // Send anything that waited for signal: read its badge if it never got read, then save it.
  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    const q = readQueue();
    if (!q.length) return;
    syncing.current = true;
    const left = [];
    for (const item of q) {
      try {
        let payload = item.payload;
        if (item.photo && !payload.photo) {
          const r = await sendBadge(item.lead_id, item.photo);
          const b = r.badge || {};
          // Fill only what wasn't typed in by hand at the booth.
          payload = { ...payload, photo: r.photo };
          Object.keys(BLANK).forEach((k) => {
            if (!payload[k] && b[k]) payload[k] = b[k];
          });
          if (!payload.email && r.contact) {
            payload.email = r.contact.email;
            payload.on_list = true;
            payload.customer_status = r.contact.status;
          }
        }
        if (payload) await axios.post(leadsApi("/save"), payload, { withCredentials: true, timeout: 30000 });
      } catch (_) {
        left.push(item);
      }
    }
    writeQueue(left);
    setQueue(left);
    syncing.current = false;
    loadRecent();
  }, [loadRecent]);

  useEffect(() => {
    loadRecent();
    sync();
    const t = setInterval(sync, 30000);
    window.addEventListener("online", sync);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", sync);
    };
  }, [loadRecent, sync]);

  const onPhoto = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    reset();
    const id = newId();
    let dataUrl = "";
    try {
      dataUrl = await shrink(file);
    } catch (_) {
      setMessage("That photo didn't open. Try again.");
      return;
    }
    setLead({ id, photo: dataUrl, uploaded: "" });
    setReading(true);
    try {
      const r = await sendBadge(id, dataUrl);
      const b = r.badge || {};
      setLead({ id, photo: dataUrl, uploaded: r.photo || "" });
      const filled = { ...BLANK, ...Object.fromEntries(Object.keys(BLANK).map((k) => [k, b[k] || ""])) };
      if (r.contact) {
        filled.email = r.contact.email;
        setContact(r.contact);
      }
      setForm(filled);
      if (r.read_error === "no_api_key") setMessage("Badge reading isn't switched on yet, so type their details in.");
      else if (r.read_error) setMessage("Couldn't read that badge. Type their details or take another photo.");
      else if (b.confidence === "low") setMessage("Hard to read. Check the name and club before saving.");
      findClub(filled.company, filled.email);
    } catch (_) {
      setMessage("No signal. Type what you can; the badge gets read when the signal's back.");
      setClub(null);
    } finally {
      setReading(false);
    }
  };

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    if (!lead) return;
    if (scannedBy) {
      try {
        localStorage.setItem(SCANNER_KEY, scannedBy);
      } catch (_) {}
    }
    const payload = {
      lead_id: lead.id,
      scanned: new Date().toISOString().slice(0, 16).replace("T", " "),
      ...form,
      on_list: !!contact,
      customer_status: contact ? contact.status : "",
      club_domain: club ? club.domain : "",
      club_logo: club && club.logo_url ? club.logo_url : "",
      interest,
      interested_in: wants,
      notes,
      follow_up: followUp,
      scanned_by: scannedBy,
      photo: lead.uploaded,
    };
    try {
      await axios.post(leadsApi("/save"), payload, { withCredentials: true, timeout: 20000 });
      setMessage("");
      reset();
      loadRecent();
    } catch (_) {
      const q = [...readQueue().filter((x) => x.lead_id !== lead.id), { lead_id: lead.id, photo: lead.uploaded ? "" : lead.photo, payload }];
      writeQueue(q);
      setQueue(q);
      reset();
      setMessage("Saved on this device. It sends itself when the signal's back.");
    }
  };

  const exportCsv = async () => {
    try {
      const r = await axios.get(leadsApi("/export.csv"), { responseType: "blob", withCredentials: true });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(r.data);
      a.download = "pga-show-leads.csv";
      a.click();
    } catch (_) {
      alert("Couldn't download the leads right now.");
    }
  };

  const name = `${form.first} ${form.last}`.trim();
  const isCustomer = contact && /customer/i.test(contact.status || "");

  return (
    <div style={S.page}>
      <div style={S.top}>
        <h1 style={S.h1}>Badge Scanner</h1>
        <span style={{ fontSize: 13, color: queue.length ? C.red : C.soft, fontWeight: 700 }}>
          {queue.length ? `${queue.length} waiting for signal` : `${recent.length} leads`}
        </span>
      </div>

      <p style={{ ...S.note, margin: "0 0 10px" }}>
        {libProgress ||
          (libMeta ? `${libMeta.count} club logos saved on this device` : "Club logos aren't on this device yet.")}
        {!libProgress && (
          <button style={{ ...S.ghost, padding: "3px 8px", marginLeft: 8, fontSize: 12 }} onClick={() => refreshLibrary(true)}>
            Update
          </button>
        )}
      </p>

      <button style={S.scan} onClick={() => camera.current && camera.current.click()}>
        {reading ? "Reading badge…" : lead ? "Scan next badge" : "Scan a badge"}
      </button>
      <input ref={camera} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={onPhoto} />
      {message && <p style={/signal|device/.test(message) ? S.note : S.warn}>{message}</p>}

      {lead && (
        <div style={S.card}>
          <ClubLogo club={club} />
          <div>
            {isCustomer && <span style={S.tag("#e7e3f3", "#3a2f6b")}>Customer</span>}
            {contact && !isCustomer && <span style={S.tag("#e3eee6", C.green)}>On our email list</span>}
            {club && club.brand && <span style={S.tag("#e6eef5", "#1f3a5a")}>{club.brand}</span>}
            {form.badge_type && <span style={S.tag(C.bone, C.soft)}>{form.badge_type}</span>}
          </div>
          <p style={S.who}>{reading ? "Reading…" : name || "Who is this?"}</p>
          <p style={S.meta}>{[form.title, form.company].filter(Boolean).join(" · ")}</p>
          <p style={S.meta}>{[form.city, form.state].filter(Boolean).join(", ")}</p>

          <div style={S.label}>How interested?</div>
          <div style={S.row}>
            {Object.keys(HEAT).map((h) => (
              <button key={h} style={S.chip(interest === h, HEAT[h])} onClick={() => setInterest(interest === h ? "" : h)}>
                {h}
              </button>
            ))}
          </div>

          <div style={S.label}>Interested in</div>
          <div style={S.row}>
            {INTERESTS.map((w) => (
              <button key={w} style={S.chip(wants.includes(w))} onClick={() => setWants((x) => (x.includes(w) ? x.filter((y) => y !== w) : [...x, w]))}>
                {w}
              </button>
            ))}
          </div>

          <div style={S.label}>Notes</div>
          <textarea style={{ ...S.input, minHeight: 70 }} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What they liked, order size, timing…" />

          <div style={S.label}>Follow up by</div>
          <input type="date" style={S.input} value={followUp} onChange={(e) => setFollowUp(e.target.value)} />

          <div style={S.label}>Their details</div>
          <div style={S.two}>
            <input style={S.input} placeholder="First" value={form.first} onChange={set("first")} />
            <input style={S.input} placeholder="Last" value={form.last} onChange={set("last")} />
          </div>
          <input style={{ ...S.input, marginTop: 8 }} placeholder="Title" value={form.title} onChange={set("title")} />
          <input
            style={{ ...S.input, marginTop: 8 }}
            placeholder="Club or company"
            value={form.company}
            onChange={set("company")}
            onBlur={() => findClub(form.company, form.email)}
          />
          <div style={{ ...S.two, marginTop: 8 }}>
            <input style={S.input} placeholder="City" value={form.city} onChange={set("city")} />
            <input style={S.input} placeholder="State" value={form.state} onChange={set("state")} />
          </div>
          <input style={{ ...S.input, marginTop: 8 }} type="email" placeholder="Email" value={form.email} onChange={set("email")} />
          <input style={{ ...S.input, marginTop: 8 }} type="tel" placeholder="Phone" value={form.phone} onChange={set("phone")} />
          <input style={{ ...S.input, marginTop: 8 }} placeholder="Your name (who scanned)" value={scannedBy} onChange={(e) => setScannedBy(e.target.value)} />

          <button style={S.save} onClick={save} disabled={reading}>
            Save lead
          </button>
          <button style={{ ...S.ghost, width: "100%", marginTop: 8 }} onClick={reset}>
            Discard
          </button>
        </div>
      )}

      <div style={S.list}>
        <div style={{ ...S.top, marginBottom: 0 }}>
          <strong>Recent scans</strong>
          <button style={S.ghost} onClick={exportCsv}>Download all</button>
        </div>
        {recent.slice(0, 25).map((r) => (
          <div key={r["Lead ID"]} style={S.item}>
            <span>
              <strong>{`${r.First} ${r.Last}`.trim() || "No name"}</strong>
              <span style={{ color: C.soft }}> · {r.Company}</span>
            </span>
            <span style={{ color: HEAT[r.Interest] || C.soft, fontWeight: 700 }}>{r.Interest || ""}</span>
          </div>
        ))}
        {!recent.length && <p style={S.note}>Scans show up here as you save them.</p>}
      </div>
    </div>
  );
}
