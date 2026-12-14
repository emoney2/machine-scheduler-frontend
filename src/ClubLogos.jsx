import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";

/* PGA Show logo library: every club's logo the finder pulled from its website.
   The shaky ones come first so a quick pass fixes them before the show. */

const api = (path) => `${API_ROOT}/club-logos${path}`;
const apiUrl = (url) => (url ? API_ROOT + url.replace(/^\/api/, "") : "");

const FILTERS = [
  { key: "check", label: "Needs a look" },
  { key: "customers", label: "Customers" },
  { key: "good", label: "Looks good" },
  { key: "companies", label: "Companies" },
  { key: "all", label: "All" },
];

const S = {
  page: { maxWidth: 1180, margin: "0 auto", padding: "20px 16px 60px", fontFamily: "system-ui, sans-serif", color: "#17211b" },
  h1: { fontSize: 26, margin: "0 0 4px" },
  sub: { color: "#56645a", margin: "0 0 16px" },
  bar: { display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", background: "#fff", border: "1px solid #d7ddd3", borderRadius: 10, padding: "12px 14px", marginBottom: 14 },
  progress: { flex: "1 1 220px", height: 8, background: "#e8ece6", borderRadius: 99, overflow: "hidden" },
  fill: (p) => ({ width: `${p}%`, height: "100%", background: "#1f3a2e", transition: "width .4s" }),
  tabs: { display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 },
  tab: (on) => ({ padding: "8px 14px", borderRadius: 8, border: "1.5px solid #1f3a2e", background: on ? "#1f3a2e" : "#fff", color: on ? "#fff" : "#1f3a2e", fontWeight: 600, cursor: "pointer" }),
  search: { flex: "1 1 220px", padding: "9px 12px", borderRadius: 8, border: "1.5px solid #c9d1c5", fontSize: 15 },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 12 },
  card: { background: "#fff", border: "1px solid #d7ddd3", borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 8 },
  logoBox: { height: 130, borderRadius: 8, background: "repeating-conic-gradient(#f1f3ef 0% 25%, #fff 0% 50%) 50% / 16px 16px", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  logo: { maxWidth: "90%", maxHeight: 118, objectFit: "contain" },
  none: { color: "#8a948c", fontSize: 13 },
  name: { fontWeight: 700, fontSize: 15, lineHeight: 1.25, cursor: "text" },
  meta: { color: "#56645a", fontSize: 12.5, wordBreak: "break-all" },
  pill: (c) => ({ display: "inline-block", fontSize: 11.5, fontWeight: 700, padding: "2px 8px", borderRadius: 99, marginRight: 6, background: c.bg, color: c.fg }),
  btns: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: "auto" },
  btn: (primary) => ({ padding: "7px 10px", borderRadius: 7, border: primary ? 0 : "1.5px solid #1f3a2e", background: primary ? "#1f3a2e" : "#fff", color: primary ? "#fff" : "#1f3a2e", fontWeight: 600, fontSize: 13, cursor: "pointer" }),
  small: { padding: "7px 12px", borderRadius: 7, border: "1.5px solid #1f3a2e", background: "#fff", color: "#1f3a2e", fontWeight: 600, cursor: "pointer" },
  empty: { color: "#56645a", padding: "30px 0" },
  err: { color: "#a13a2a", margin: "8px 0" },
};

const CONF = {
  high: { bg: "#e3eee6", fg: "#1f3a2e", label: "Good match" },
  medium: { bg: "#f3ead9", fg: "#6b4a1f", label: "Probably right" },
  low: { bg: "#f6e0dc", fg: "#8a2a1d", label: "Check this" },
};

function stateLabel(row) {
  if (row.approved) return { bg: "#1f3a2e", fg: "#fff", label: "Approved" };
  if (row.state === "found") return CONF[row.confidence] || CONF.low;
  if (row.state === "unreachable") return { bg: "#f6e0dc", fg: "#8a2a1d", label: "Site didn't load" };
  if (row.state === "no_logo") return { bg: "#f6e0dc", fg: "#8a2a1d", label: "No logo found" };
  return { bg: "#f6e0dc", fg: "#8a2a1d", label: "Not checked" };
}

function needsLook(row) {
  if (row.approved) return false;
  return row.state !== "found" || row.confidence !== "high";
}

/* Logos sit behind the login, so they're fetched with the session token and shown as blobs. */
function Logo({ url, version }) {
  const [src, setSrc] = useState("");
  const box = useRef(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    if (!box.current || seen) return undefined;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setSeen(true), { rootMargin: "300px" });
    io.observe(box.current);
    return () => io.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!url || !seen) return undefined;
    let alive = true;
    let made = "";
    axios
      .get(apiUrl(url), { responseType: "blob", withCredentials: true, params: { v: version } })
      .then((r) => {
        if (!alive) return;
        made = URL.createObjectURL(r.data);
        setSrc(made);
      })
      .catch(() => alive && setSrc(""));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url, version, seen]);

  return (
    <div ref={box} style={S.logoBox}>
      {url && src ? <img src={src} alt="" style={S.logo} /> : <span style={S.none}>{url ? "Loading…" : "No logo yet"}</span>}
    </div>
  );
}

function ClubCard({ row, onChange }) {
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(row.name || row.listed_name || row.domain);
  const [version, setVersion] = useState(row.checked || 0);
  const [candidate, setCandidate] = useState(0);
  const file = useRef(null);
  const tag = stateLabel(row);
  const candidates = row.candidate_count || 0;

  const send = async (label, data, isForm = false) => {
    setBusy(label);
    try {
      const r = await axios.post(api("/review"), data, {
        withCredentials: true,
        headers: isForm ? { "Content-Type": "multipart/form-data" } : undefined,
      });
      onChange(r.data.club);
      setVersion(Date.now());
    } catch (e) {
      alert(e?.response?.data?.error || "That didn't save. Try again.");
    } finally {
      setBusy("");
    }
  };

  const nextCandidate = () => {
    const n = (candidate + 1) % Math.max(candidates, 1);
    setCandidate(n);
    send("next", { domain: row.domain, candidate: n });
  };

  const upload = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const fd = new FormData();
    fd.append("domain", row.domain);
    fd.append("file", f);
    send("upload", fd, true);
    e.target.value = "";
  };

  const saveName = () => {
    setEditing(false);
    if (name.trim() && name.trim() !== row.name) send("name", { domain: row.domain, name: name.trim() });
  };

  return (
    <div style={S.card}>
      <Logo url={row.logo_url} version={version} />
      <div>
        <span style={S.pill(tag)}>{tag.label}</span>
        {row.status === "Customer" && <span style={S.pill({ bg: "#e7e3f3", fg: "#3a2f6b" })}>Customer</span>}
        {row.kind === "company" && <span style={S.pill({ bg: "#e6eef5", fg: "#1f3a5a" })}>Company</span>}
        {row.kind === "course" && row.brand && <span style={S.pill({ bg: "#e6eef5", fg: "#1f3a5a" })}>{row.brand}</span>}
      </div>
      {editing ? (
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => e.key === "Enter" && saveName()}
          style={{ ...S.search, flex: "none", fontWeight: 700 }}
        />
      ) : (
        <div style={S.name} title="Tap to fix the name" onClick={() => setEditing(true)}>
          {row.name || row.listed_name || row.domain}
        </div>
      )}
      <div style={S.meta}>
        {row.site ? (
          <a href={row.site} target="_blank" rel="noreferrer" style={{ color: "#56645a" }}>
            {row.page ? row.page.replace(/^https?:\/\/(www\.)?/, "") : row.domain}
          </a>
        ) : (
          row.domain
        )}
      </div>
      <div style={S.btns}>
        {row.logo_url && !row.approved && (
          <button style={S.btn(true)} disabled={!!busy} onClick={() => send("ok", { domain: row.domain, approve: true })}>
            {busy === "ok" ? "Saving…" : "Looks right"}
          </button>
        )}
        {candidates > 1 && (
          <button style={S.btn(false)} disabled={!!busy} onClick={nextCandidate}>
            {busy === "next" ? "…" : "Try another"}
          </button>
        )}
        <button style={S.btn(false)} disabled={!!busy} onClick={() => file.current && file.current.click()}>
          {busy === "upload" ? "Uploading…" : "Upload logo"}
        </button>
        <input ref={file} type="file" accept="image/*,.svg,.pdf,.ai,application/pdf" style={{ display: "none" }} onChange={upload} />
      </div>
    </div>
  );
}

export default function ClubLogos() {
  const [clubs, setClubs] = useState([]);
  const [status, setStatus] = useState(null);
  const [filter, setFilter] = useState("check");
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);

  const loadLibrary = useCallback(async () => {
    try {
      const r = await axios.get(api("/library"), { withCredentials: true });
      setClubs(r.data.clubs || []);
      setErr("");
    } catch (e) {
      setErr(e?.response?.status === 401 ? "Sign in to the app first." : "Couldn't load the logo library.");
    } finally {
      setLoaded(true);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const r = await axios.get(api("/status"), { withCredentials: true });
      setStatus(r.data);
      return r.data;
    } catch (_) {
      return null;
    }
  }, []);

  useEffect(() => {
    loadLibrary();
    loadStatus();
  }, [loadLibrary, loadStatus]);

  // While a run is going, refresh the progress and pick up new logos.
  useEffect(() => {
    if (!status || !status.running) return undefined;
    const t = setInterval(async () => {
      const s = await loadStatus();
      if (s && (!s.running || s.done % 20 === 0)) loadLibrary();
    }, 5000);
    return () => clearInterval(t);
  }, [status, loadStatus, loadLibrary]);

  const run = async (body) => {
    try {
      await axios.post(api("/run"), body || {}, { withCredentials: true });
      loadStatus();
    } catch (e) {
      alert(e?.response?.data?.error || "Couldn't start the logo finder.");
    }
  };

  const update = (row) => setClubs((list) => list.map((c) => (c.domain === row.domain ? { ...c, ...row } : c)));

  const counts = useMemo(
    () => ({
      check: clubs.filter((c) => c.kind !== "company" && needsLook(c)).length,
      customers: clubs.filter((c) => c.status === "Customer").length,
      good: clubs.filter((c) => c.kind !== "company" && !needsLook(c)).length,
      companies: clubs.filter((c) => c.kind === "company").length,
      all: clubs.length,
    }),
    [clubs]
  );

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase();
    const rank = (c) => (c.status === "Customer" ? 0 : 1) * 10 + (c.state === "found" ? { low: 0, medium: 1, high: 2 }[c.confidence] ?? 0 : -1);
    return clubs
      .filter((c) => {
        if (filter === "check") return c.kind !== "company" && needsLook(c);
        if (filter === "customers") return c.status === "Customer";
        if (filter === "good") return c.kind !== "company" && !needsLook(c);
        if (filter === "companies") return c.kind === "company";
        return true;
      })
      .filter((c) => !words || `${c.name} ${c.listed_name} ${c.domain} ${c.brand || ""}`.toLowerCase().includes(words))
      .sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));
  }, [clubs, filter, q]);

  const pct = status && status.total ? Math.round((status.done / status.total) * 100) : 0;

  return (
    <div style={S.page}>
      <h1 style={S.h1}>Club Logos</h1>
      <p style={S.sub}>Every club from the email list with the logo pulled from its website. Fix the shaky ones before the show and the badge scanner uses these.</p>

      <div style={S.bar}>
        {status && status.running ? (
          <>
            <strong>Finding logos… {status.done} of {status.total}</strong>
            <div style={S.progress}><div style={S.fill(pct)} /></div>
            <button style={S.small} onClick={() => run({ stop: true })}>Pause</button>
          </>
        ) : (
          <>
            <strong>{counts.good} ready · {counts.check} need a look</strong>
            <div style={{ flex: 1 }} />
            <button style={S.small} onClick={() => run()}>{clubs.length ? "Finish the rest" : "Find logos"}</button>
            {clubs.length > 0 && (
              <button style={S.small} onClick={() => window.confirm("Check every club's website again? Approved logos are kept.") && run({ redo: true })}>
                Check all again
              </button>
            )}
          </>
        )}
      </div>

      {err && <p style={S.err}>{err}</p>}

      <div style={S.tabs}>
        {FILTERS.map((f) => (
          <button key={f.key} style={S.tab(filter === f.key)} onClick={() => setFilter(f.key)}>
            {f.label} ({counts[f.key]})
          </button>
        ))}
        <input style={S.search} placeholder="Search clubs" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {loaded && shown.length === 0 && (
        <p style={S.empty}>
          {clubs.length === 0
            ? status && status.running
              ? "The first logos will show up here in a minute."
              : "No logos yet. Tap Find logos to start."
            : filter === "check"
            ? "Nothing left to check."
            : "No clubs here."}
        </p>
      )}

      <div style={S.grid}>
        {shown.map((row) => (
          <ClubCard key={row.domain} row={row} onChange={update} />
        ))}
      </div>
    </div>
  );
}
