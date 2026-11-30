import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, getSession, setSession } from "./api";
import "./portal.css";

// On jrclientportal.com the portal is the whole site; on the shop app's domain it lives under /portal.
const BASE = /(^|\.)jrclientportal\.com$/i.test(window.location.hostname || "") ? "" : "/portal";
const isVerifyPath = (p) => /\/verify\/?$/.test(p || "");

/* ─── small pieces ─────────────────────────────────────────────────────────── */

function Patch() {
  return (
    <div className="pt-patch" aria-label="JR & Co.">
      <span>JR&nbsp;&amp;&nbsp;Co.</span>
    </div>
  );
}

function Shell({ children, step, onSignOut }) {
  return (
    <div className="pt-page">
      <header className="pt-head">
        <Patch />
        {step ? <p className="pt-steps">{step}</p> : null}
        {onSignOut ? (
          <button type="button" className="pt-link" onClick={onSignOut}>
            Sign out
          </button>
        ) : null}
      </header>
      <main className="pt-main">{children}</main>
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="pt-field">
      <span className="pt-label">{label}</span>
      {children}
      {hint ? <span className="pt-hint">{hint}</span> : null}
    </label>
  );
}

function Choices({ label, options, value, onChange, multi = false, hint }) {
  const selected = multi ? value || [] : [value];
  function toggle(opt) {
    if (!multi) return onChange(opt);
    onChange(selected.includes(opt) ? selected.filter((o) => o !== opt) : [...selected, opt]);
  }
  return (
    <fieldset className="pt-field">
      <legend className="pt-label">{label}</legend>
      <div className="pt-chips" role={multi ? "group" : "radiogroup"}>
        {options.map((opt) => {
          const on = selected.includes(opt);
          return (
            <button
              type="button"
              key={opt}
              className={`pt-chip${on ? " is-on" : ""}`}
              role={multi ? "checkbox" : "radio"}
              aria-checked={on}
              onClick={() => toggle(opt)}
            >
              {opt}
            </button>
          );
        })}
      </div>
      {hint ? <span className="pt-hint">{hint}</span> : null}
    </fieldset>
  );
}

function ErrorLine({ error }) {
  return error ? (
    <p className="pt-error" role="alert">
      {error}
    </p>
  ) : null;
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async (fn) => {
    setBusy(true);
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

/* ─── sign in ──────────────────────────────────────────────────────────────── */

function SignIn({ onSignedIn }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const { busy, error, setError, run } = useSubmit();

  async function send(e) {
    e && e.preventDefault();
    const ok = await run(() => api("auth/start", { method: "POST", body: { email } }));
    if (ok) setSent(true);
  }

  async function verify(e) {
    e.preventDefault();
    const r = await run(() => api("auth/verify", { method: "POST", body: { email, code } }));
    if (r) onSignedIn(r);
  }

  if (sent) {
    return (
      <Shell>
        <h1 className="pt-title">Check your email</h1>
        <p className="pt-lede">
          We sent a sign-in link to <b>{email}</b>. Tap it on this device, or type the 6-digit code from the email.
        </p>
        <form onSubmit={verify} className="pt-form">
          <Field label="Code">
            <input
              className="pt-input pt-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              autoFocus
            />
          </Field>
          <ErrorLine error={error} />
          <button className="pt-btn" disabled={busy || code.length !== 6}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <div className="pt-row">
          <button type="button" className="pt-link" onClick={send} disabled={busy}>
            Send it again
          </button>
          <button
            type="button"
            className="pt-link"
            onClick={() => {
              setSent(false);
              setCode("");
              setError("");
            }}
          >
            Use a different email
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="pt-title">Design and order your club's headcovers</h1>
      <p className="pt-lede">Sign in with your email. No password — we'll send you a link.</p>
      <form onSubmit={send} className="pt-form">
        <Field label="Email">
          <input
            className="pt-input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@yourclub.com"
            autoFocus
            required
          />
        </Field>
        <ErrorLine error={error} />
        <button className="pt-btn" disabled={busy || !email.trim()}>
          {busy ? "Sending…" : "Email me a sign-in link"}
        </button>
      </form>
      <p className="pt-fine">For golf clubs that buy wholesale from JR &amp; Co.</p>
    </Shell>
  );
}

function VerifyLink({ onSignedIn }) {
  const loc = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const t = new URLSearchParams(loc.search).get("t") || "";
    api("auth/verify", { method: "POST", body: { token: t } })
      .then((r) => {
        onSignedIn(r);
        navigate(BASE || "/", { replace: true });
      })
      .catch((e) => setError(e.message));
  }, [loc.search, navigate, onSignedIn]);
  return (
    <Shell>
      {error ? (
        <>
          <h1 className="pt-title">That link didn't work</h1>
          <p className="pt-lede">{error}</p>
          <button className="pt-btn" onClick={() => navigate(BASE || "/", { replace: true })}>
            Get a new link
          </button>
        </>
      ) : (
        <p className="pt-lede">Signing you in…</p>
      )}
    </Shell>
  );
}

/* ─── questionnaire, part 1: you ───────────────────────────────────────────── */

function formatPhone(v) {
  const d = String(v || "").replace(/\D/g, "").slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

function Profile({ me, onMe, onSignOut }) {
  const m = me.member;
  const o = me.options;
  const [f, setF] = useState({
    firstName: m.first_name || "",
    lastName: m.last_name || "",
    role: m.role || "",
    phone: formatPhone(m.phone),
    notify: m.notify_pref || "Text",
    moved: m.prev_club ? "yes" : "",
    prevClub: m.prev_club || "",
    acceptTerms: false,
  });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v && v.target ? v.target.value : v }));
  const { busy, error, run } = useSubmit();

  async function save(e) {
    e.preventDefault();
    const body = { ...f, prevClub: f.moved === "yes" ? f.prevClub : "" };
    const r = await run(() => api("profile", { method: "POST", body }));
    if (r) onMe(r.me);
  }

  return (
    <Shell step={me.club ? null : "Step 1 of 2: About you"} onSignOut={onSignOut}>
      <h1 className="pt-title">Welcome. Tell us who you are.</h1>
      <p className="pt-lede">About 30 seconds. Signed in as {m.email}.</p>
      <form onSubmit={save} className="pt-form">
        <div className="pt-two">
          <Field label="First name">
            <input className="pt-input" autoComplete="given-name" value={f.firstName} onChange={set("firstName")} />
          </Field>
          <Field label="Last name">
            <input className="pt-input" autoComplete="family-name" value={f.lastName} onChange={set("lastName")} />
          </Field>
        </div>
        <Choices label="Your role" options={o.roles} value={f.role} onChange={set("role")} />
        <Field label="Mobile number" hint="For order updates. We never share it.">
          <input
            className="pt-input"
            type="tel"
            autoComplete="tel"
            value={f.phone}
            onChange={(e) => setF((s) => ({ ...s, phone: formatPhone(e.target.value) }))}
          />
        </Field>
        <Choices label="Send order updates by" options={o.notify} value={f.notify} onChange={set("notify")} />
        <Choices
          label="Were you at another club before this one?"
          options={["No", "Yes"]}
          value={f.moved === "yes" ? "Yes" : f.moved === "no" ? "No" : ""}
          onChange={(v) => setF((s) => ({ ...s, moved: v === "Yes" ? "yes" : "no" }))}
        />
        {f.moved === "yes" ? (
          <Field label="Which club?">
            <input className="pt-input" value={f.prevClub} onChange={set("prevClub")} />
          </Field>
        ) : null}
        {!m.terms_accepted_at ? (
          <label className="pt-check">
            <input
              type="checkbox"
              checked={f.acceptTerms}
              onChange={(e) => setF((s) => ({ ...s, acceptTerms: e.target.checked }))}
            />
            <span>
              I understand the design tools, patterns and designs here belong to JR &amp; Co. and are for ordering
              from JR &amp; Co. only.
            </span>
          </label>
        ) : null}
        <ErrorLine error={error} />
        <button className="pt-btn" disabled={busy}>
          {busy ? "Saving…" : "Continue"}
        </button>
      </form>
    </Shell>
  );
}

/* ─── questionnaire, part 2: your club ─────────────────────────────────────── */

function ClubStep({ me, onMe, onSignOut }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [creating, setCreating] = useState(false);
  const { busy, error, run } = useSubmit();

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`clubs?q=${encodeURIComponent(q.trim())}`)
        .then((r) => setResults(r.clubs || []))
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  async function join(club) {
    const r = await run(() => api("club/join", { method: "POST", body: { clubId: club.id } }));
    if (r) onMe(r.me);
  }

  if (creating) return <NewClub me={me} onMe={onMe} onBack={() => setCreating(false)} initialName={q} onSignOut={onSignOut} />;

  return (
    <Shell step="Step 2 of 2: Your club" onSignOut={onSignOut}>
      <h1 className="pt-title">Which club are you with?</h1>
      <p className="pt-lede">If your club already orders from us, join it and you'll see its logo and order history.</p>
      <div className="pt-form">
        <Field label="Club name">
          <input className="pt-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Start typing" autoFocus />
        </Field>
        {results.length ? (
          <ul className="pt-list">
            {results.map((c) => (
              <li key={c.id}>
                <span>{c.name}</span>
                <button type="button" className="pt-btn pt-btn-small" disabled={busy} onClick={() => join(c)}>
                  Join
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <ErrorLine error={error} />
        <button type="button" className="pt-btn pt-btn-quiet" onClick={() => setCreating(true)}>
          {q.trim().length >= 2 && !results.length ? `Set up ${q.trim()}` : "My club isn't listed — set it up"}
        </button>
      </div>
    </Shell>
  );
}

const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");

function NewClub({ me, onMe, onBack, initialName, onSignOut }) {
  const o = me.options;
  const [f, setF] = useState({
    name: initialName || "",
    clubType: "",
    holes: "",
    shipTo: { line1: "", line2: "", city: "", state: "", zip: "" },
    interests: [],
    buySeasons: [],
    heardFrom: "",
    apEmail: "",
    colors: [],
  });
  const [more, setMore] = useState(false);
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v && v.target ? v.target.value : v }));
  const ship = (k) => (e) => setF((s) => ({ ...s, shipTo: { ...s.shipTo, [k]: e.target.value } }));
  const { busy, error, run } = useSubmit();

  async function save(e) {
    e.preventDefault();
    const r = await run(() => api("club/create", { method: "POST", body: f }));
    if (r) onMe(r.me);
  }

  return (
    <Shell step="Step 2 of 2: Your club" onSignOut={onSignOut}>
      <h1 className="pt-title">Set up your club</h1>
      <p className="pt-lede">About a minute. You only do this once — everyone else at your club just joins.</p>
      <form onSubmit={save} className="pt-form">
        <Field label="Club name">
          <input className="pt-input" value={f.name} onChange={set("name")} />
        </Field>
        <Choices label="Club type" options={o.clubTypes} value={f.clubType} onChange={set("clubType")} />
        <fieldset className="pt-field">
          <legend className="pt-label">Shipping address</legend>
          <input className="pt-input" placeholder="Street address" autoComplete="address-line1" value={f.shipTo.line1} onChange={ship("line1")} />
          <input className="pt-input" placeholder="Suite, building (optional)" autoComplete="address-line2" value={f.shipTo.line2} onChange={ship("line2")} />
          <div className="pt-three">
            <input className="pt-input" placeholder="City" autoComplete="address-level2" value={f.shipTo.city} onChange={ship("city")} />
            <select className="pt-input" value={f.shipTo.state} onChange={ship("state")} autoComplete="address-level1">
              <option value="">State</option>
              {STATES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <input className="pt-input" placeholder="ZIP" inputMode="numeric" autoComplete="postal-code" value={f.shipTo.zip} onChange={ship("zip")} />
          </div>
        </fieldset>

        {!more ? (
          <button type="button" className="pt-link pt-more" onClick={() => setMore(true)}>
            Add a few optional details (helps us show you the right things)
          </button>
        ) : (
          <div className="pt-optional">
            <Choices label="Holes" options={o.holes} value={f.holes} onChange={set("holes")} />
            <Choices label="Products you're interested in" options={o.products} value={f.interests} onChange={set("interests")} multi />
            <Choices label="When do you usually buy?" options={o.seasons} value={f.buySeasons} onChange={set("buySeasons")} multi />
            <ColorPicks value={f.colors} onChange={set("colors")} />
            <Choices label="How did you hear about us?" options={o.heardFrom} value={f.heardFrom} onChange={set("heardFrom")} />
            <Field label="Accounts payable email" hint="Where invoices should go.">
              <input className="pt-input" type="email" value={f.apEmail} onChange={set("apEmail")} />
            </Field>
          </div>
        )}
        <ErrorLine error={error} />
        <button className="pt-btn" disabled={busy}>
          {busy ? "Sending…" : "Send for approval"}
        </button>
        <button type="button" className="pt-link" onClick={onBack}>
          Back to search
        </button>
      </form>
    </Shell>
  );
}

function ColorPicks({ value, onChange }) {
  const colors = value || [];
  return (
    <fieldset className="pt-field">
      <legend className="pt-label">Club colors (up to 3)</legend>
      <div className="pt-swatches">
        {colors.map((c, i) => (
          <span className="pt-swatch" key={i}>
            <input
              type="color"
              value={c}
              aria-label={`Club color ${i + 1}`}
              onChange={(e) => onChange(colors.map((x, j) => (j === i ? e.target.value : x)))}
            />
            <button type="button" className="pt-x" aria-label="Remove color" onClick={() => onChange(colors.filter((_, j) => j !== i))}>
              ×
            </button>
          </span>
        ))}
        {colors.length < 3 ? (
          <button type="button" className="pt-chip" onClick={() => onChange([...colors, "#1f3a2e"])}>
            Add a color
          </button>
        ) : null}
      </div>
    </fieldset>
  );
}

/* ─── waiting ──────────────────────────────────────────────────────────────── */

function Pending({ me, onMe, onSignOut }) {
  const clubWaiting = me.club && me.club.status === "pending";
  const declined = me.club && me.club.status === "declined";
  useEffect(() => {
    const t = setInterval(() => {
      api("me").then((r) => onMe(r.me)).catch(() => {});
    }, 60000);
    return () => clearInterval(t);
  }, [onMe]);
  return (
    <Shell onSignOut={onSignOut}>
      <h1 className="pt-title">{declined ? "We couldn't set up this account" : "You're almost in"}</h1>
      <p className="pt-lede">
        {declined
          ? "Give us a call and we'll sort it out."
          : clubWaiting
          ? `We're setting up ${me.club.name}. You'll get an email the moment it's ready — usually the same business day.`
          : `We're confirming you with ${me.club ? me.club.name : "your club"}. You'll get an email as soon as you're in.`}
      </p>
    </Shell>
  );
}

/* ─── dashboard ────────────────────────────────────────────────────────────── */

function Dashboard({ me, onMe, onSignOut }) {
  const club = me.club;
  const m = me.member;
  return (
    <Shell onSignOut={onSignOut}>
      <h1 className="pt-title">{club.name}</h1>
      <p className="pt-lede">Hi {m.first_name}. Everything your club has designed and ordered lives here.</p>

      <section className="pt-section">
        <h2 className="pt-h2">Designs in progress</h2>
        <p className="pt-empty">
          The Headcover Studio is coming to this page next. You'll pick a cover, add your logo and approve the proof
          right here.
        </p>
      </section>
      <section className="pt-section">
        <h2 className="pt-h2">Open orders</h2>
        <p className="pt-empty">Nothing in production right now.</p>
      </section>
      <section className="pt-section">
        <h2 className="pt-h2">Past orders</h2>
        <p className="pt-empty">Your club's past orders will show here, with a one-tap reorder.</p>
      </section>

      <Team me={me} />
      <ClubDetails me={me} onMe={onMe} />
    </Shell>
  );
}

function Team({ me }) {
  const [members, setMembers] = useState(null);
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const { busy, error, run } = useSubmit();

  const load = useCallback(() => {
    api("club/members").then((r) => setMembers(r.members)).catch(() => setMembers([]));
  }, []);
  useEffect(load, [load]);

  async function invite(e) {
    e.preventDefault();
    const r = await run(() => api("club/invite", { method: "POST", body: { email } }));
    if (r) {
      setNote(
        r.needsApproval
          ? `We'll confirm ${email} and email them once they're approved.`
          : `${email} is in. We emailed them a link.`
      );
      setEmail("");
      load();
    }
  }

  async function remove(person) {
    const name = person.first_name ? `${person.first_name} ${person.last_name || ""}`.trim() : person.email;
    if (!window.confirm(`Remove ${name} from ${me.club.name}? They lose access right away. Their designs and orders stay with the club.`)) return;
    const r = await run(() => api("club/remove", { method: "POST", body: { memberId: person.id } }));
    if (r) setMembers(r.members);
  }

  return (
    <section className="pt-section">
      <h2 className="pt-h2">Your team</h2>
      {members === null ? (
        <p className="pt-empty">Loading…</p>
      ) : (
        <ul className="pt-people">
          {members.map((p) => (
            <li key={p.id}>
              <div>
                <b>{p.first_name ? `${p.first_name} ${p.last_name || ""}` : p.email}</b>
                <span className="pt-meta">
                  {p.role || "Hasn't signed in yet"}
                  {p.status === "pending" ? " · waiting for approval" : ""}
                  {p.status === "invited" ? " · invited" : ""}
                </span>
              </div>
              {me.canManage && p.id !== me.member.id ? (
                <button type="button" className="pt-link pt-danger" onClick={() => remove(p)} disabled={busy}>
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={invite} className="pt-invite">
        <input
          className="pt-input"
          type="email"
          placeholder="Coworker's email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-label="Coworker's email"
        />
        <button className="pt-btn pt-btn-small" disabled={busy || !email.trim()}>
          Invite
        </button>
      </form>
      <ErrorLine error={error} />
      {note ? <p className="pt-note">{note}</p> : null}
    </section>
  );
}

function ClubDetails({ me, onMe }) {
  const c = me.club;
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    shipTo: c.ship_to || {},
    apEmail: c.ap_email || "",
    colors: c.colors || [],
  });
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useSubmit();
  const ship = (k) => (e) => setF((s) => ({ ...s, shipTo: { ...s.shipTo, [k]: e.target.value } }));

  async function save(e) {
    e.preventDefault();
    const r = await run(() => api("club/update", { method: "POST", body: f }));
    if (r) {
      onMe(r.me);
      setSaved(true);
      setOpen(false);
    }
  }

  const s = c.ship_to || {};
  return (
    <section className="pt-section">
      <h2 className="pt-h2">Club details</h2>
      {!open ? (
        <>
          <p className="pt-empty">
            Ships to {s.line1}
            {s.line2 ? `, ${s.line2}` : ""}, {s.city}, {s.state} {s.zip}
            {c.ap_email ? <><br />Invoices to {c.ap_email}</> : null}
          </p>
          {saved ? <p className="pt-note">Saved.</p> : null}
          <button type="button" className="pt-link" onClick={() => setOpen(true)}>
            Edit club details
          </button>
        </>
      ) : (
        <form onSubmit={save} className="pt-form">
          <Field label="Street address">
            <input className="pt-input" value={f.shipTo.line1 || ""} onChange={ship("line1")} />
          </Field>
          <input className="pt-input" placeholder="Suite, building (optional)" value={f.shipTo.line2 || ""} onChange={ship("line2")} />
          <div className="pt-three">
            <input className="pt-input" placeholder="City" value={f.shipTo.city || ""} onChange={ship("city")} />
            <select className="pt-input" value={f.shipTo.state || ""} onChange={ship("state")}>
              <option value="">State</option>
              {STATES.map((st) => (
                <option key={st}>{st}</option>
              ))}
            </select>
            <input className="pt-input" placeholder="ZIP" value={f.shipTo.zip || ""} onChange={ship("zip")} />
          </div>
          <Field label="Accounts payable email">
            <input className="pt-input" type="email" value={f.apEmail} onChange={(e) => setF((x) => ({ ...x, apEmail: e.target.value }))} />
          </Field>
          <ColorPicks value={f.colors} onChange={(v) => setF((x) => ({ ...x, colors: v }))} />
          <ErrorLine error={error} />
          <div className="pt-row">
            <button className="pt-btn" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </button>
            <button type="button" className="pt-link" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/* ─── app ──────────────────────────────────────────────────────────────────── */

export default function PortalApp() {
  const loc = useLocation();
  const navigate = useNavigate();
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(!!getSession());

  useEffect(() => {
    document.title = "JR & Co. Portal";
    // Load the typeface on its own so a slow or blocked font server never blocks the page.
    if (!document.getElementById("pt-font")) {
      const link = document.createElement("link");
      link.id = "pt-font";
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..800&display=swap";
      document.head.appendChild(link);
    }
  }, []);

  const startPath = useRef(loc.pathname);
  useEffect(() => {
    if (!getSession() || isVerifyPath(startPath.current)) {
      setLoading(false);
      return;
    }
    api("me")
      .then((r) => setMe(r.me))
      .catch(() => setMe(null))
      .finally(() => setLoading(false));
  }, []);

  const onSignedIn = useCallback((r) => {
    setSession(r.session);
    setMe(r.me);
  }, []);

  const signOut = useCallback(() => {
    setSession("");
    setMe(null);
    navigate(BASE || "/", { replace: true });
  }, [navigate]);

  if (isVerifyPath(loc.pathname)) return <VerifyLink onSignedIn={onSignedIn} />;
  if (loading) {
    return (
      <Shell>
        <p className="pt-lede">Loading…</p>
      </Shell>
    );
  }
  if (!me) return <SignIn onSignedIn={onSignedIn} />;
  const props = { me, onMe: setMe, onSignOut: signOut };
  if (me.step === "profile") return <Profile {...props} />;
  if (me.step === "club") return <ClubStep {...props} />;
  if (me.step === "pending") return <Pending {...props} />;
  return <Dashboard {...props} />;
}
