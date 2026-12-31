import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, getSession, setSession } from "./api";
import RepPortal from "./RepPortal";
import "./portal.css";

// On jrclientportal.com the portal is the whole site; on the shop app's domain it lives under /portal.
const BASE = /(^|\.)jrclientportal\.com$/i.test(window.location.hostname || "") ? "" : "/portal";
const isVerifyPath = (p) => /\/verify\/?$/.test(p || "");
const qrTokenOf = (p) => ((p || "").match(/\/d\/([A-Za-z0-9_-]{8,80})\/?$/) || [])[1] || "";
const OPEN_KEY = "jrco.portal.openDesign";   // the design to open once they're in (from the QR code)

// Brand: black and bone, the same as jrcogolf.com.
const THEME = "bone";

/* ─── small pieces ─────────────────────────────────────────────────────────── */

function Logo({ big }) {
  return <img className="pt-logo" src="/brand/jr-logo-white.png" alt="JR & Co." style={big ? { height: 64 } : null} />;
}

function Bar({ onSignOut }) {
  return (
    <header className="pt-bar">
      <Logo />
      {onSignOut ? (
        <button type="button" className="pt-link" onClick={onSignOut}>
          Sign out
        </button>
      ) : null}
    </header>
  );
}

export function Shell({ children, onSignOut, wide }) {
  return (
    <div className="pt-page" data-theme={THEME}>
      <Bar onSignOut={onSignOut} />
      {wide ? children : <main className="pt-main">{children}</main>}
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="pt-field">
      <span className="pt-label">{label}</span>
      {children}
      {hint ? <span className="pt-hint">{hint}</span> : null}
    </label>
  );
}

export function Choices({ label, options, value, onChange, multi = false, all = false, hint }) {
  const selected = multi ? value || [] : [value];
  const allOn = multi && options.every((o) => selected.includes(o));
  function toggle(opt) {
    if (!multi) return onChange(opt);
    onChange(selected.includes(opt) ? selected.filter((o) => o !== opt) : [...selected, opt]);
  }
  return (
    <fieldset className="pt-field">
      <legend className="pt-label">{label}</legend>
      <div className="pt-chips" role={multi ? "group" : "radiogroup"}>
        {all ? (
          <button
            type="button"
            className={`pt-chip pt-chip-all${allOn ? " is-on" : ""}`}
            aria-pressed={allOn}
            onClick={() => onChange(allOn ? [] : [...options])}
          >
            All
          </button>
        ) : null}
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

export function ErrorLine({ error }) {
  return error ? (
    <p className="pt-error" role="alert">
      {error}
    </p>
  ) : null;
}

export function useSubmit() {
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

function readFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    // Illustrator files come through as PDFs (the server reads the PDF inside them)
    const ai = /\.ai$/i.test(file.name || "") || /postscript|illustrator/i.test(file.type || "");
    r.onload = () => resolve({ name: file.name, type: ai ? "application/illustrator" : file.type || "application/octet-stream", data: String(r.result) });
    r.onerror = () => reject(new Error("That file couldn't be read."));
    r.readAsDataURL(file);
  });
}

function formatPhone(v) {
  const d = String(v || "").replace(/\D/g, "").slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/* ─── home: sign in or create an account ───────────────────────────────────── */

function Home({ onSignedIn }) {
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const { busy, error, setError, run } = useSubmit();

  async function send(e) {
    if (e) e.preventDefault();
    const ok = await run(() => api("auth/start", { method: "POST", body: { email } }));
    if (ok) setSent(true);
  }

  async function verify(e) {
    e.preventDefault();
    const r = await run(() => api("auth/verify", { method: "POST", body: { email, code } }));
    if (r) onSignedIn(r);
  }

  return (
    <div className="pt-page pt-home" data-theme={THEME}>
      <header className="pt-bar">
        <Logo big />
      </header>
      <main className="pt-home-main">
        {sent ? (
          <>
            <h1 className="pt-home-title">Check your email</h1>
            <p className="pt-home-sub">
              We sent a link to {email}. Tap it, or type the 6 digit code from the email.
            </p>
            <form onSubmit={verify} className="pt-home-card pt-form">
              <input
                className="pt-input pt-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                aria-label="6 digit code"
                autoFocus
              />
              <ErrorLine error={error} />
              <button className="pt-btn" disabled={busy || code.length !== 6}>
                {busy ? "Signing in" : "Sign in"}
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
          </>
        ) : (
          <>
            <h1 className="pt-home-title">Client Portal</h1>
            <p className="pt-home-sub">For JR &amp; Co. wholesale accounts</p>
            <div className="pt-home-card">
              <div className="pt-switch" role="tablist">
                <button type="button" role="tab" aria-selected={mode === "signin"} className={mode === "signin" ? "is-on" : ""} onClick={() => setMode("signin")}>
                  Sign in
                </button>
                <button type="button" role="tab" aria-selected={mode === "create"} className={mode === "create" ? "is-on" : ""} onClick={() => setMode("create")}>
                  Create an account
                </button>
              </div>
              <form onSubmit={send} className="pt-form">
                <input
                  className="pt-input"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Your email"
                  aria-label="Email"
                  required
                />
                <ErrorLine error={error} />
                <button className="pt-btn" disabled={busy || !email.trim()}>
                  {busy ? "Sending" : mode === "signin" ? "Email me a sign in link" : "Create my account"}
                </button>
              </form>
              <p className="pt-fine">
                {mode === "signin"
                  ? "No password needed. We'll email you a link to sign in."
                  : "We'll email you a link to get started. It takes about two minutes."}
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function VerifyLink({ onSignedIn }) {
  const loc = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // signs in only when the person taps the button: email virus scanners open every link in an email, and
  // signing in on page load let them use up the sign in before the customer ever saw it
  const go = () => {
    setBusy(true);
    const t = new URLSearchParams(loc.search).get("t") || "";
    api("auth/verify", { method: "POST", body: { token: t } })
      .then((r) => {
        onSignedIn(r);
        navigate(BASE || "/", { replace: true });
      })
      .catch((e) => { setError(e.message); setBusy(false); });
  };
  return (
    <div className="pt-page pt-home" data-theme={THEME}>
      <header className="pt-bar">
        <Logo big />
      </header>
      <main className="pt-home-main">
        {error ? (
          <>
            <h1 className="pt-home-title">That link didn't work</h1>
            <p className="pt-home-sub">{error}</p>
            <div className="pt-home-card">
              <button className="pt-btn" onClick={() => navigate(BASE || "/", { replace: true })}>
                Get a new link
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="pt-home-title">Welcome to the JR &amp; Co. Client Portal</h1>
            <div className="pt-home-card">
              <button className="pt-btn" disabled={busy} onClick={go}>
                {busy ? "Signing you in" : "Sign in"}
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/* ─── about you ────────────────────────────────────────────────────────────── */

function Profile({ me, onMe, onSignOut }) {
  const m = me.member;
  const o = me.options;
  const [f, setF] = useState({
    firstName: m.first_name || "",
    lastName: m.last_name || "",
    role: m.role || "",
    phone: formatPhone(m.phone),
    acceptTerms: false,
  });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v && v.target ? v.target.value : v }));
  const { busy, error, run } = useSubmit();

  async function save(e) {
    e.preventDefault();
    const r = await run(() => api("profile", { method: "POST", body: f }));
    if (r) onMe(r.me);
  }

  return (
    <Shell onSignOut={onSignOut}>
      <div className="pt-center">
        <h1 className="pt-title">Tell us who you are</h1>
        <p className="pt-lede">About 30 seconds. You're signed in as {m.email}.</p>
      </div>
      <form onSubmit={save} className="pt-form">
        <div className="pt-block">
          <div className="pt-two">
            <Field label="First name">
              <input className="pt-input" autoComplete="given-name" value={f.firstName} onChange={set("firstName")} />
            </Field>
            <Field label="Last name">
              <input className="pt-input" autoComplete="family-name" value={f.lastName} onChange={set("lastName")} />
            </Field>
          </div>
          <Choices label="Your role" options={o.roles} value={f.role} onChange={set("role")} />
          <Field label="Mobile number" hint="So we can reach you about your orders. We never share it.">
            <input
              className="pt-input"
              type="tel"
              autoComplete="tel"
              value={f.phone}
              onChange={(e) => setF((s) => ({ ...s, phone: formatPhone(e.target.value) }))}
            />
          </Field>
          {!m.terms_accepted_at ? (
            <label className="pt-check">
              <input type="checkbox" checked={f.acceptTerms} onChange={(e) => setF((s) => ({ ...s, acceptTerms: e.target.checked }))} />
              <span>
                I understand the design tools, patterns and designs here belong to JR &amp; Co. and are for ordering from
                JR &amp; Co. only.
              </span>
            </label>
          ) : null}
        </div>
        <ErrorLine error={error} />
        <button className="pt-btn" disabled={busy}>
          {busy ? "Saving" : "Continue"}
        </button>
      </form>
    </Shell>
  );
}

/* ─── your club ────────────────────────────────────────────────────────────── */

const EMPTY_ACCOUNT = {
  shipAddr1: "", shipAddr2: "", shipAddr3: "", city: "", state: "", zip: "",
  shipEmail: "", shipPhone: "", billingSame: "yes",
  billFirst: "", billLast: "", billAddr1: "", billAddr2: "", billAddr3: "", billCity: "", billState: "", billZip: "",
  billPhone: "", billEmail1: "", billEmail2: "", billEmail3: "", paymentPreference: "", notTaxExempt: false, taxFile: null,
};

export function StateSelect({ value, onChange, states, label = "State" }) {
  return (
    <select className="pt-input" value={value} onChange={onChange} aria-label={label}>
      <option value="">{label}</option>
      {states.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
}

function LogoPicker({ logos, onAdd, onRemove }) {
  const input = useRef(null);
  async function pickFiles(files) {
    const list = [];
    for (const file of Array.from(files || [])) list.push(await readFile(file));
    if (list.length) onAdd(list);
  }
  return (
    <>
      <div
        className="pt-drop"
        role="button"
        tabIndex={0}
        onClick={() => input.current && input.current.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current && input.current.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          pickFiles(e.dataTransfer.files);
        }}
      >
        <input ref={input} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp,application/pdf,.ai" multiple onChange={(e) => pickFiles(e.target.files)} />
        Drop logo files here, or tap to choose. PNG, JPG, SVG, PDF or Illustrator.
      </div>
      {logos.length ? (
        <div className="pt-logos">
          {logos.map((l, i) => (
            <div className="pt-logo-tile" key={i}>
              {/^image\//.test(l.type) ? <img src={l.data} alt={l.name} /> : <span>{l.name}</span>}
              <button type="button" className="pt-link pt-danger" style={{ position: "absolute", top: 2, right: 6, fontSize: 13 }} onClick={() => onRemove(i)}>
                Remove
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

function AccountFields({ acct, setAcct, o }) {
  const a = (k) => (e) => setAcct((s) => ({ ...s, [k]: e && e.target ? e.target.value : e }));
  const phone = (k) => (e) => setAcct((s) => ({ ...s, [k]: formatPhone(e.target.value) }));
  return (
    <>
    <Field label="Shipping address">
      <input className="pt-input" autoComplete="address-line1" value={acct.shipAddr1} onChange={a("shipAddr1")} />
    </Field>
    <input className="pt-input" placeholder="Address line 2 (optional)" aria-label="Address line 2" autoComplete="address-line2" value={acct.shipAddr2} onChange={a("shipAddr2")} />
    <input className="pt-input" placeholder="Address line 3 (optional)" aria-label="Address line 3" autoComplete="address-line3" value={acct.shipAddr3} onChange={a("shipAddr3")} />
    <div className="pt-three">
      <input className="pt-input" placeholder="City" aria-label="Shipping city" autoComplete="address-level2" value={acct.city} onChange={a("city")} />
      <StateSelect value={acct.state} onChange={a("state")} states={o.states} />
      <input className="pt-input" placeholder="ZIP" aria-label="Shipping ZIP" inputMode="numeric" autoComplete="postal-code" value={acct.zip} onChange={a("zip")} />
    </div>
    <div className="pt-two">
      <Field label="Shipping email">
        <input className="pt-input" type="email" value={acct.shipEmail} onChange={a("shipEmail")} />
      </Field>
      <Field label="Shipping phone">
        <input className="pt-input" type="tel" value={acct.shipPhone} onChange={phone("shipPhone")} />
      </Field>
    </div>
    <Choices
      label="Is your billing address the same as your shipping address?"
      options={["Yes", "No"]}
      value={acct.billingSame === "no" ? "No" : "Yes"}
      onChange={(v) => setAcct((s) => ({ ...s, billingSame: v === "No" ? "no" : "yes" }))}
    />
    {acct.billingSame === "no" ? (
      <>
        <div className="pt-two">
          <Field label="Billing first name">
            <input className="pt-input" value={acct.billFirst} onChange={a("billFirst")} />
          </Field>
          <Field label="Billing last name">
            <input className="pt-input" value={acct.billLast} onChange={a("billLast")} />
          </Field>
        </div>
        <Field label="Billing address">
          <input className="pt-input" value={acct.billAddr1} onChange={a("billAddr1")} />
        </Field>
        <input className="pt-input" placeholder="Address line 2 (optional)" aria-label="Billing address line 2" value={acct.billAddr2} onChange={a("billAddr2")} />
        <input className="pt-input" placeholder="Address line 3 (optional)" aria-label="Billing address line 3" value={acct.billAddr3} onChange={a("billAddr3")} />
        <div className="pt-three">
          <input className="pt-input" placeholder="City" aria-label="Billing city" value={acct.billCity} onChange={a("billCity")} />
          <StateSelect value={acct.billState} onChange={a("billState")} states={o.states} />
          <input className="pt-input" placeholder="ZIP" aria-label="Billing ZIP" value={acct.billZip} onChange={a("billZip")} />
        </div>
      </>
    ) : null}
    <Field label="Billing phone">
      <input className="pt-input" type="tel" value={acct.billPhone} onChange={phone("billPhone")} />
    </Field>
    <Field label="Billing email">
      <input className="pt-input" type="email" value={acct.billEmail1} onChange={a("billEmail1")} />
    </Field>
    <div className="pt-two">
      <input className="pt-input" type="email" placeholder="Second billing email (optional)" aria-label="Second billing email" value={acct.billEmail2} onChange={a("billEmail2")} />
      <input className="pt-input" type="email" placeholder="Third billing email (optional)" aria-label="Third billing email" value={acct.billEmail3} onChange={a("billEmail3")} />
    </div>
    <fieldset className="pt-field">
      <legend className="pt-label">How would you like to pay?</legend>
      <div className="pt-radios">
        {o.payment.map((p) => (
          <label className="pt-radio" key={p.value}>
            <input type="radio" name="pay" checked={acct.paymentPreference === p.value} onChange={() => setAcct((s) => ({ ...s, paymentPreference: p.value }))} />
            <span>{p.label}</span>
          </label>
        ))}
      </div>
      <span className="pt-hint">Credit card adds 3% to your invoice to cover processing fees.</span>
    </fieldset>
    <fieldset className="pt-field">
      <legend className="pt-label">Sales tax exempt certificate</legend>
      <input
        className="pt-input"
        type="file"
        accept="application/pdf,image/*"
        onChange={async (e) => {
          const file = e.target.files && e.target.files[0];
          setAcct((s) => ({ ...s, taxFile: null }));
          if (file) {
            const r = await readFile(file);
            setAcct((s) => ({ ...s, taxFile: r, notTaxExempt: false }));
          }
        }}
      />
      <label className="pt-check">
        <input type="checkbox" checked={acct.notTaxExempt} disabled={!!acct.taxFile} onChange={(e) => setAcct((s) => ({ ...s, notTaxExempt: e.target.checked }))} />
        <span>We're not tax exempt.</span>
      </label>
    </fieldset>
    </>
  );
}

function ClubStep({ me, onMe, onSignOut }) {
  const o = me.options;
  const [f, setF] = useState({ name: "", city: "", state: "", hasAccount: false, clubType: "", holes: "", interests: [], buySeasons: [], heardFrom: "" });
  const [acct, setAcct] = useState(EMPTY_ACCOUNT);
  const [logos, setLogos] = useState([]);
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v && v.target ? v.target.value : v }));
  const { busy, error, run } = useSubmit();

  async function save(e) {
    e.preventDefault();
    const body = { ...f, logos, account: f.hasAccount ? null : acct };
    const r = await run(() => api("club/claim", { method: "POST", body }));
    if (r) onMe(r.me);
  }

  return (
    <Shell onSignOut={onSignOut}>
      <div className="pt-center">
        <h1 className="pt-title">Your club</h1>
        <p className="pt-lede">Tell us where you work. We'll confirm you with your club before anything opens up.</p>
      </div>
      <form onSubmit={save} className="pt-form">
        <div className="pt-block">
          <Field label="Club name">
            <input className="pt-input" value={f.name} onChange={set("name")} autoComplete="organization" />
          </Field>
          <div className="pt-two">
            <Field label="City">
              <input className="pt-input" value={f.city} onChange={set("city")} />
            </Field>
            <Field label="State">
              <StateSelect value={f.state} onChange={set("state")} states={o.states} />
            </Field>
          </div>
        </div>

        <div className="pt-block">
          <h2 className="pt-block-title">Wholesale account</h2>
          <p className="pt-block-note">Shipping, billing and payment, so we can invoice and ship your orders.</p>
          <label className="pt-check">
            <input type="checkbox" checked={f.hasAccount} onChange={(e) => setF((s) => ({ ...s, hasAccount: e.target.checked }))} />
            <span>My club already has a JR &amp; Co. wholesale account. Skip this part.</span>
          </label>
          {!f.hasAccount ? (
            <>
              <AccountFields acct={acct} setAcct={setAcct} o={o} />
            </>
          ) : null}
        </div>

        <div className="pt-block">
          <h2 className="pt-block-title">Club logos</h2>
          <p className="pt-block-note">Add every version you use. They'll be ready whenever you design.</p>
          <LogoPicker logos={logos} onAdd={(list) => setLogos((l) => [...l, ...list].slice(0, 12))} onRemove={(i) => setLogos((l) => l.filter((_, j) => j !== i))} />
        </div>

        <div className="pt-block">
          <h2 className="pt-block-title">A few more details</h2>
          <Choices label="Club type" options={o.clubTypes} value={f.clubType} onChange={set("clubType")} />
          <Choices label="Holes" options={o.holes} value={f.holes} onChange={set("holes")} />
          <Choices label="Products you're interested in" options={o.products} value={f.interests} onChange={set("interests")} multi all />
          <Choices label="When do you usually buy?" options={o.seasons} value={f.buySeasons} onChange={set("buySeasons")} multi />
          <Choices label="How did you hear about us?" options={o.heardFrom} value={f.heardFrom} onChange={set("heardFrom")} />
        </div>

        <ErrorLine error={error} />
        <button className="pt-btn" disabled={busy}>
          {busy ? "Sending" : "Submit for approval"}
        </button>
      </form>
    </Shell>
  );
}

/* A new company's first order: shipping, billing and tax, right after they approve. */
function OrderAccount({ me, onMe, onBack }) {
  const [acct, setAcct] = useState({ ...EMPTY_ACCOUNT, shipEmail: me.member.email || "", billEmail1: me.member.email || "" });
  const { busy, error, run } = useSubmit();
  async function save(e) {
    e.preventDefault();
    const r = await run(() => api("club/account", { method: "POST", body: { account: acct } }));
    if (r) onMe(r.me);
  }
  return (
    <form onSubmit={save} className="pt-form">
      <div className="pt-block">
        <h2 className="pt-block-title">One last step to place your order</h2>
        <p className="pt-block-note">
          Where to ship, who to bill, and your sales tax exempt form. You only do this once. Then we confirm your order with you.
        </p>
        <AccountFields acct={acct} setAcct={setAcct} o={me.options} />
      </div>
      <ErrorLine error={error} />
      <button className="pt-btn" disabled={busy}>
        {busy ? "Sending" : "Send and place my order"}
      </button>{" "}
      {onBack ? (
        <button type="button" className="pt-link" onClick={onBack}>
          Finish later
        </button>
      ) : null}
    </form>
  );
}

/* ─── waiting ──────────────────────────────────────────────────────────────── */

function Pending({ me, onMe, onSignOut }) {
  useEffect(() => {
    const t = setInterval(() => {
      api("me").then((r) => onMe(r.me)).catch(() => {});
    }, 60000);
    return () => clearInterval(t);
  }, [onMe]);
  const name = me.pendingClubName || "your club";
  return (
    <Shell onSignOut={onSignOut}>
      <div className="pt-center">
        <h1 className="pt-title">You're almost in</h1>
        <p className="pt-lede">
          Thanks, {me.member.first_name}. We're confirming you with <b>{name}</b>. You'll get an email as soon as you're
          in, usually the same business day.
        </p>
      </div>
    </Shell>
  );
}

/* ─── dashboard ────────────────────────────────────────────────────────────── */

const SECTIONS = [
  ["designs", "Designs in progress"],
  ["open", "Open orders"],
  ["past", "Past orders"],
  ["team", "Your team"],
  ["logos", "Logos"],
  ["details", "Club details"],
];

export function Modal({ title, children, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="pt-modal-back" onClick={onClose}>
      <div className="pt-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function Dashboard({ me, onMe, onSignOut }) {
  const club = me.club;
  const [section, setSection] = useState("designs");
  const [pickingLogo, setPickingLogo] = useState(false);
  const primary = (club.logos || []).find((l) => l.id === club.primaryLogo);
  const label = SECTIONS.find((s) => s[0] === section)[1];
  useEffect(() => {
    loadOrders().catch(() => {});   // get a head start on the orders screens
  }, []);

  return (
    <Shell onSignOut={onSignOut} wide>
      {me.preview ? (
        <p className="pt-preview">
          Preview of {club.name}'s portal. This is exactly what they see. Nothing you click here is saved.
        </p>
      ) : null}
      <div className="pt-dash">
        <aside className="pt-side">
          <div className="pt-side-top">
            {primary ? (
              <button type="button" className="pt-club-logo" onClick={() => setPickingLogo(true)} title="Change logo">
                <img src={primary.url} alt={`${club.name} logo`} />
              </button>
            ) : null}
            <p className="pt-club-name">{club.name}</p>
          </div>
          <nav className="pt-nav" aria-label="Sections">
            {SECTIONS.map(([id, name]) => (
              <button key={id} type="button" className={section === id ? "is-on" : ""} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>
                {name}
              </button>
            ))}
          </nav>
        </aside>
        <main className="pt-dash-main">
          <h1 className="pt-title">{label}</h1>
          {section === "designs" ? <Designs me={me} onMe={onMe} /> : null}
          {section === "open" || section === "past" ? <Orders me={me} which={section} /> : null}
          {section === "team" ? <Team me={me} /> : null}
          {section === "logos" ? <Logos me={me} onMe={onMe} /> : null}
          {section === "details" ? <ClubDetails me={me} onMe={onMe} /> : null}
        </main>
      </div>
      {pickingLogo ? (
        <Modal title="Choose your logo" onClose={() => setPickingLogo(false)}>
          <LogoGrid
            me={me}
            onMe={(next) => {
              onMe(next);
              setPickingLogo(false);
            }}
          />
        </Modal>
      ) : null}
    </Shell>
  );
}

const STATUS = {
  waiting: "Ready for your review",
  updated: "New version ready",
  approved: "Approved",
  changes: "Changes requested",
  ordered: "Ordered",
};

export function when(v) {
  if (!v) return "";
  try {
    // "2026-09-28" is a calendar day: read it as local, or US time zones show the day before.
    const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch (_) {
    return "";
  }
}

const MIN_QTY = 6;
const ASK_PRODUCTS = ["Driver", "Fairway", "Hybrid", "Blade", "Mallet", "Mid Mallet"];
const REASONS = ["Member-guest", "Tournament", "Holiday", "Shop stock"];
const ORDER_REASONS = [...REASONS, "Other"];
const CHOICES = [
  { v: "love", label: "Keep" },
  { v: "change", label: "Change" },
  { v: "drop", label: "Not for us" },
];

function startChoices(d) {
  const sel = {};
  (d.pages || []).forEach((pg) => {
    const base = pg.products.find((x) => x.base) || pg.products[0];
    sel[pg.letter] = base ? [{ product: base.product, reaction: "", qty: "", note: "" }] : [];
  });
  return sel;
}


/* ─── the approval flow: one design at a time, then the order ──────────────────────────────────────────
   In a preview nothing is sent: the last step shows what JR & Co. would get. */
const ALL_PRODUCTS = ["Driver", "Fairway", "Hybrid", "Blade", "Mallet", "Mid Mallet", "Center Shaft Mallet", "DF3 Mallet",
  "Barrel", "Alignment Stick Cover", "Zipper Pouch", "Valuables Pouch", "Range Finder Case", "Yardage Book Holder",
  "Scorecard Holder", "Wine Tote", "Printed Towel"];
// "Barrel" is the driver (its name before the fairway had one of its own)
const prodLabel = (p) => (p === "Barrel" ? "Barrel Driver" : p || "");
const PRODUCT_WORD = /(driver|fairway|hybrid|blade|mallet|putter)$/i;
const ANSWERS = [
  { v: "love", label: "Love it as is" },
  { v: "change", label: "I want changes" },
  { v: "maybe", label: "Maybe" },
  { v: "no", label: "Not for us" },
];
const ANSWER_WORD = { love: "Love it as is", change: "Changes", maybe: "Maybe", no: "Not for us" };
const TURNAROUND = "about 6 weeks";

function cleanNames(pages) {
  // "bushesdriver" -> "Bushes"; two designs both called "Camo" -> "Camo 1", "Camo 2"
  const base = pages.map((pg) => {
    let n = (pg.name || "").trim();
    if (n && !/\s/.test(n) && n === n.toLowerCase()) {
      n = n.replace(PRODUCT_WORD, "") || n;
      n = n.charAt(0).toUpperCase() + n.slice(1);
    }
    return n || `Design ${pg.letter}`;
  });
  const seen = {};
  base.forEach((n) => (seen[n] = (seen[n] || 0) + 1));
  const count = {};
  return base.map((n) => (seen[n] > 1 ? `${n} ${(count[n] = (count[n] || 0) + 1)}` : n));
}

/* A text box exactly as tall as what's typed in it. */
function AutoText({ value, onChange, placeholder, inputRef, label }) {
  const own = useRef(null);
  const ref = inputRef || own;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value, ref]);
  return (
    <textarea ref={ref} className="pt-input pt-autotext" rows={1} placeholder={placeholder} aria-label={label || placeholder}
      value={value} onChange={(e) => onChange(e.target.value)} />
  );
}

/* Pictures are fetched once and kept, so tapping a product or the next design shows it at once. */
const loadedPics = new Map();   // url -> Promise that settles when the picture is ready to show
// a picture that won't load was replaced by a newer save while this page was open: fetch the design list again
// (new links) instead of leaving a broken picture up. At most once every 20 seconds.
let staleAt = 0;
function picFailed(url) {
  loadedPics.delete(url);
  if (Date.now() - staleAt < 20000) return;
  staleAt = Date.now();
  window.dispatchEvent(new Event("pt-stale-pictures"));
}
function preloadPic(url) {
  if (!url) return Promise.resolve();
  if (!loadedPics.has(url)) {
    loadedPics.set(url, new Promise((done) => {
      const im = new Image();
      im.decoding = "async";
      im.onload = () => (im.decode ? im.decode().catch(() => {}).then(done) : done());
      im.onerror = () => { picFailed(url); done(); };
      im.src = url;
    }));
  }
  return loadedPics.get(url);
}
/* Shows the new picture as soon as it's ready; until then the last one stays up with a small spinner. */
function SwapImg({ src, alt }) {
  const [shown, setShown] = useState(src);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (src === shown) return undefined;
    let live = true;
    const slow = setTimeout(() => live && setWaiting(true), 120);
    preloadPic(src).then(() => {
      if (!live) return;
      clearTimeout(slow);
      setWaiting(false);
      setShown(src);
    });
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [src, shown]);
  return (
    <div className="pt-swap">
      <img src={shown} alt={alt} onError={() => picFailed(shown)} />
      {waiting ? <span className="pt-spinner pt-swap-spin" aria-label="Loading" /> : null}
    </div>
  );
}
/* How many: the first tap of plus jumps to the minimum, then plus and minus go by 1; minus from the minimum goes back to 0. */
function Qty({ value, min, onChange, label }) {
  const n = Number(value) || 0, m = Math.max(1, min || 1);
  const down = n <= m ? 0 : n - 1, up = n < m ? m : n + 1;
  return (
    <div className="pt-qtystep" role="group" aria-label={label}>
      <button type="button" className="pt-sq" disabled={!n} aria-label={n <= m ? "Remove" : "1 fewer"} onClick={() => onChange(down ? String(down) : "")}>
        −
      </button>
      <span aria-live="polite">{n}</span>
      <button type="button" className="pt-sq" aria-label={n < m ? `Add ${m}` : "1 more"} onClick={() => onChange(String(up))}>
        +
      </button>
    </div>
  );
}

const STANDARD_RULES = { product: 6, design: 12, customProduct: 12, customDesign: 24, flexible: false };

/* The conversation on one design: what the club asked, JR & Co.'s answers, and a box to write back. */
function Thread({ number, letter, threads, preview, onThreads }) {
  const msgs = (threads && threads[letter || ""]) || [];
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const jrLast = msgs.length && msgs[msgs.length - 1].from === "jr";
  async function send() {
    const t = text.trim();
    if (!t) return;
    setBusy(true); setErr("");
    try {
      const r = await api(`designs/${encodeURIComponent(number)}/reply`, { method: "POST", body: { letter: letter || "", text: t } });
      setText(""); setOpen(false);
      if (r && r.threads && onThreads) onThreads(r.threads);
    } catch (e) { setErr((e && e.message) || "That didn't send. Try again."); }
    setBusy(false);
  }
  if (!msgs.length) return null;
  return (
    <div className="pt-thread">
      {msgs.map((x, k) => (
        <div key={k} className={`pt-msg ${x.from === "jr" ? "jr" : "club"}`}>
          <span className="pt-msg-who">{x.from === "jr" ? "JR & Co." : x.who || "You"}</span>
          <p>{x.text}</p>
        </div>
      ))}
      {preview ? null : open ? (
        <div className="pt-msg-reply">
          <textarea className="pt-input" rows={3} value={text} placeholder="Write back to JR & Co." onChange={(e) => setText(e.target.value)} aria-label="Your reply" />
          {err ? <p className="pt-error">{err}</p> : null}
          <div className="pt-msg-btns">
            <button type="button" className="pt-btn" disabled={busy || !text.trim()} onClick={send}>{busy ? "Sending..." : "Send"}</button>
            <button type="button" className="pt-link" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" className="pt-link" onClick={() => setOpen(true)}>{jrLast ? "Reply to JR & Co." : "Add a note"}</button>
      )}
    </div>
  );
}

function ReviewFlow({ d, preview, clubId, minRules, onBack, onSaved }) {
  const [threads, setThreads] = useState(d.threads || {});
  const pages = d.pages;
  const names = cleanNames(pages);
  const R = minRules || STANDARD_RULES;
  // their progress is kept on this device, so closing the page halfway loses nothing
  const KEY = `pt.review.${clubId || ""}.${d.number}.${d.updated}`;
  const saved = useRef(undefined);
  if (saved.current === undefined) {
    try { saved.current = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) { saved.current = null; }
  }
  // After JR & Co. makes their changes, their earlier answers carry over: love stays love, not for us stays,
  // and only the designs they asked to change (and any new ones) need another look.
  const prev = d.previous && d.previous.items ? d.previous : null;
  const again = useRef(null);
  if (again.current === null) {
    const ask = {};
    if (prev) {
      const items = prev.items || [];
      const of = (L) => items.filter((x) => x.letter === L);
      const r0 = {}, s0 = {}, q0 = {}, maybe = new Set(prev.maybe || []);
      pages.forEach((pg) => {
        const xs = of(pg.letter);
        const kind = xs.some((x) => x.reaction === "change") ? "change" : xs.some((x) => x.reaction === "love") ? "love"
          : xs.some((x) => x.reaction === "drop") ? "no" : maybe.has(pg.letter) ? "maybe" : "";
        if (kind === "change") ask[pg.letter] = xs.map((x) => x.note).filter(Boolean).filter((v, k, a) => a.indexOf(v) === k).join(" ") || "Changes";
        else if (kind) r0[pg.letter] = kind;
        const counted = xs.filter((x) => x.reaction !== "drop" && x.product);
        if (counted.length) s0[pg.letter] = counted.map((x) => x.product);
        const q = {};
        counted.forEach((x) => { if (x.qty > 0) q[x.product] = String(x.qty); });
        if (Object.keys(q).length) q0[pg.letter] = q;
      });
      again.current = { ask, react: r0, sel: s0, qty: q0 };
    } else again.current = { ask };
  }
  const askedBefore = again.current.ask;   // letter -> what they asked to change last time
  const second = !!prev && !Object.keys(saved.current || {}).length;
  const was = saved.current || (second ? {
    react: again.current.react, sel: again.current.sel, qty: again.current.qty, seenAll: true,
    turn: prev.neededBy ? "sooner" : "", neededBy: prev.neededBy || "", reason: prev.reason || "",
    i: Math.max(0, pages.findIndex((pg) => !again.current.react[pg.letter])),
  } : {});
  const [step, setStep] = useState(was.step === "order" ? "order" : "look");
  const [i, setI] = useState(Math.min(was.i || 0, pages.length - 1));
  const [react, setReact] = useState(was.react || {});    // letter -> love | change | maybe | no
  const [sel, setSel] = useState(was.sel || {});          // letter -> products picked, in the order picked (last one is the big one)
  const [notes, setNotes] = useState(was.notes || {});    // letter -> the changes they want
  const [qty, setQty] = useState(was.qty || {});          // letter -> {product: how many}
  const [turn, setTurn] = useState(was.turn || "");       // normal | sooner
  const [neededBy, setNeededBy] = useState(was.neededBy || "");
  const [reason, setReason] = useState(was.reason || "");
  const [note, setNote] = useState(was.note || "");
  const [other, setOther] = useState(was.other || "");
  const [seenAll, setSeenAll] = useState(!!was.seenAll);
  const [sent, setSent] = useState(null);
  const [flash, setFlash] = useState(
    second
      ? `We updated the ${Object.keys(askedBefore).length === 1 ? "design" : `${Object.keys(askedBefore).length} designs`} you asked to change. Your other answers are kept, so just look at the ones marked To do.`
      : Object.keys(was.react || {}).length ? "Welcome back. Your answers were saved, so you can pick up where you left off." : ""
  );
  const touch = useRef(null);
  const noteBox = useRef(null);
  const { busy, error, setError, run } = useSubmit();

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ step, i, react, sel, notes, qty, turn, neededBy, reason, note, other, seenAll })); } catch (_) {}
  }, [KEY, step, i, react, sel, notes, qty, turn, neededBy, reason, note, other, seenAll]);
  useEffect(() => {   // the review gets the whole screen: no page title, and no menu on a phone
    document.body.classList.add("pt-flowing");
    return () => document.body.classList.remove("pt-flowing");
  }, []);

  const pic = (pg, p) => pg.products.find((x) => x.product === p);
  const baseOf = (pg) => (pg.products.find((x) => x.base) || pg.products[0] || {}).product || pg.baseProduct || "Driver";
  const isCustom = (pg) => (pg.custom != null ? pg.custom : pg.products.length <= 1);   // custom art: we draw it on any product they ask for (older pictures: guessed from how many products it has)
  const productsOf = (pg) => [...ALL_PRODUCTS, ...pg.products.map((x) => x.product).filter((p) => !ALL_PRODUCTS.includes(p))];
  const can = (pg, p) => !!pic(pg, p) || isCustom(pg);
  const picked = (pg) => sel[pg.letter] || [baseOf(pg)];
  const inOrder = (pg) => productsOf(pg).filter((p) => picked(pg).includes(p));
  const unanswered = pages.filter((pg) => !react[pg.letter]);

  const go = (n) => {
    setFlash("");
    setI(Math.max(0, Math.min(pages.length - 1, n)));
    window.scrollTo(0, 0);
  };
  const finish = () => {
    setSeenAll(true);
    const skipped = pages.findIndex((pg) => !react[pg.letter]);
    if (skipped >= 0) {
      setFlash(`${unanswered.length} ${unanswered.length === 1 ? "design still needs" : "designs still need"} an answer. Here's the first one.`);
      setI(skipped);
    } else setStep("order");
    window.scrollTo(0, 0);
  };
  // first time through, Next goes page by page; after that it goes to the next one still open
  const next = () => {
    if (!seenAll) return i < pages.length - 1 ? go(i + 1) : finish();
    let k = pages.findIndex((pg, n) => n > i && !react[pg.letter]);
    if (k < 0) k = pages.findIndex((pg, n) => n !== i && !react[pg.letter]);
    if (k < 0) finish();
    else go(k);
  };
  const tapProduct = (pg, p) =>
    setSel((s) => {
      const on = s[pg.letter] || [baseOf(pg)];
      if (on.includes(p)) return on.length > 1 ? { ...s, [pg.letter]: on.filter((x) => x !== p) } : s;   // one always shows
      return { ...s, [pg.letter]: [...on, p] };                                                          // the newest is the big one
    });
  const bringUp = (pg, p) => setSel((s) => ({ ...s, [pg.letter]: [...picked(pg).filter((x) => x !== p), p] }));
  const answer = (v) => {
    setReact((r) => ({ ...r, [pages[i].letter]: v }));
    if (v === "change") setTimeout(() => noteBox.current && noteBox.current.focus(), 50);
  };

  useEffect(() => {
    const here = pages[i];
    const near = [pages[i + 1], pages[i - 1], pages[i + 2]].filter(Boolean);
    const urls = [
      ...here.products.map((x) => x.url),
      ...near.map((pg) => (pic(pg, picked(pg)[picked(pg).length - 1]) || pg.products[0] || {}).url),
      ...near.flatMap((pg) => pg.products.map((x) => x.url)),
      // the rest: only each design's first picture (the strip), not every product of every design (300+ pictures
      // queued at once made the one on screen wait)
      ...pages.map((pg) => (pg.products[0] || {}).url),
    ];
    let live = true;
    (async () => {   // a few at a time, in that order
      for (let k = 0; k < urls.length && live; k += 4) await Promise.all(urls.slice(k, k + 4).map(preloadPic));
    })();
    return () => {
      live = false;
    };
  }, [i]);
  const group = (v) => pages.filter((pg) => react[pg.letter] === v);
  const linesOf = (v) => group(v).flatMap((pg) => inOrder(pg).map((p) => ({ pg, product: p, n: Number((qty[pg.letter] || {})[p]) || 0 })));
  const loveLines = linesOf("love"), changeLines = linesOf("change");
  const pieces = [...loveLines, ...changeLines].reduce((n, x) => n + x.n, 0);
  const setN = (pg, p, v) => setQty((q) => ({ ...q, [pg.letter]: { ...(q[pg.letter] || {}), [p]: v.replace(/[^0-9]/g, "") } }));
  const asked = [...loveLines, ...changeLines].filter((x) => !pic(x.pg, x.product));
  const hasChanges = group("change").length > 0 || asked.length > 0;
  // each design: so many of each product, and so many in total (custom art needs more)
  // a design JR & Co. opened up to any quantity (the box on the design in the Studio): no minimum at all
  const SHAPE = 24;   // a true custom shape (the Studio's box): 24 pieces of one product, never split across products
  const ruleOf = (pg) => (pg.anyQty ? { each: 1, total: 0, any: true } : pg.shape ? { each: SHAPE, total: SHAPE, shape: true } : isCustom(pg) ? { each: R.customProduct, total: R.customDesign } : { each: R.product, total: R.design });
  const shortOf = (pg, lines) => {
    const { each, total, shape } = ruleOf(pg);
    const xs = lines.filter((x) => x.pg === pg && (react[pg.letter] === "love" || x.n > 0));
    if (!xs.length) return null;
    if (shape) {
      const used = xs.filter((x) => x.n > 0);
      if (used.length > 1) return `${names[pages.indexOf(pg)]}: ${SHAPE} of one product only`;
      return used.reduce((n, x) => n + x.n, 0) < SHAPE ? `${names[pages.indexOf(pg)]}: at least ${SHAPE} of one product` : null;
    }
    const low = xs.find((x) => x.n < each);
    if (low) return `${names[pages.indexOf(pg)]} ${prodLabel(low.product)}: at least ${each}`;
    const sum = xs.reduce((n, x) => n + x.n, 0);
    return sum < total ? `${names[pages.indexOf(pg)]}: at least ${total} in total` : null;
  };
  // when a design is short of its total: it has to reach the total, but the total can be split across products
  const splitNote = (pg) => {
    const { each, total, any, shape } = ruleOf(pg);
    if (shape) return `This is a custom shape, so it's made ${SHAPE} at a time on one product. It can't be split across products.`;
    if (any || total <= each) return "";
    const ps = [...pg.products.map((x) => x.product), ...productsOf(pg)], a = ps[0] || "Driver", b = ps.find((x) => x !== a) || "Fairway";
    const plural = (x) => (/s$/i.test(x) ? x : `${x}s`);
    return total >= each * 2
      ? `${isCustom(pg) ? "Since this is custom art, it" : "This design"} has to be ${total} in total, but you can split it into ${each}s across products, like ${each} ${plural(a)} and ${each} ${plural(b)}.`
      : `This design has to be ${total} in total, but you can split it across products, with at least ${each} of each.`;
  };
  const ruleText = (pg) => {
    const { each, total, any, shape } = ruleOf(pg);
    if (any) return "Any quantity";
    if (shape) return `Custom shape: at least ${SHAPE} of one product`;
    if (each <= 1) return `At least ${total} of this design, any mix of products`;
    return total > each ? `At least ${each} of each product, ${total} in total` : `At least ${each} of each product`;
  };
  const missingQty = group("love").map((pg) => shortOf(pg, loveLines)).filter(Boolean);
  const state = unanswered.length
    ? { label: `Answer every design (${unanswered.length} left)`, off: true }
    : hasChanges
    ? { label: "Send my changes", action: "changes" }
    : !loveLines.length
    ? { label: "Send my answers", action: "changes" }
    : missingQty.length
    ? { label: `Add how many: ${missingQty[0]}`, off: true }
    : !turn || (turn === "sooner" && !neededBy)
    ? { label: "Choose your turnaround", off: true }
    : { label: "Approve and order", action: "approve" };

  async function send() {
    setError("");
    const noNote = group("change").find((pg) => !(notes[pg.letter] || "").trim());
    if (noNote) return setError(`Tell us what to change on ${names[pages.indexOf(noNote)]}.`);
    const short = group("change").map((pg) => shortOf(pg, changeLines)).find(Boolean)
      // designs kept as is with a quantity typed in follow the same minimums, even when the answer is "Send my changes"
      || (hasChanges ? group("love").map((pg) => shortOf(pg, loveLines.filter((x) => x.n > 0))).find(Boolean) : null);
    if (short) {
      const pg = pages.find((x) => short.startsWith(names[pages.indexOf(x)]));
      const tip = pg ? splitNote(pg) : "";
      return setError(`${short}, or leave the quantities empty for now.${tip ? ` ${tip}` : ""}`);
    }
    if (state.off) return setError(`${state.label}.`);
    const items = [
      ...loveLines.filter((x) => x.n > 0).map((x) => (pic(x.pg, x.product)
        ? { letter: x.pg.letter, product: x.product, reaction: "love", qty: x.n, note: "" }
        : { letter: x.pg.letter, product: x.product, reaction: "change", qty: x.n, note: `Please draw it on a ${x.product}`, asked: true })),
      // a design they want changed: every product they picked goes to JR & Co., with or without a quantity (only the
      // first one used to go when no quantities were typed, so "smaller logo on the blade" arrived on the Driver alone)
      ...group("change").map((pg) => changeLines.filter((x) => x.pg === pg).map((x) => ({ letter: pg.letter, product: x.product, reaction: "change", qty: x.n,
        note: (notes[pg.letter] || "").trim(), asked: !pic(pg, x.product) }))).flat(),
      ...group("no").map((pg) => ({ letter: pg.letter, product: baseOf(pg), reaction: "drop", qty: 0, note: "" })),
    ];
    const maybes = group("maybe").map((pg) => names[pages.indexOf(pg)]);
    const body = {
      maybes: group("maybe").map((pg) => pg.letter),
      action: state.action, items, reason: reason === "Other" && other.trim() ? `Other: ${other.trim()}` : reason,
      neededBy: turn === "sooner" ? neededBy : "",
      note: [note.trim(), turn === "sooner" && neededBy ? `Needs it sooner than normal turnaround: by ${when(neededBy)}` : "",
        maybes.length ? `Maybe: ${maybes.join(", ")}` : ""].filter(Boolean).join("\n"),
    };
    if (preview) return setSent(body);
    const r = await run(() => api(`designs/${encodeURIComponent(d.number)}/review`, { method: "POST", body }));
    if (r) {
      try { localStorage.removeItem(KEY); } catch (_) {}
      onSaved(r.designs, state.action);
    }
  }

  const stripRef = useRef(null);
  useEffect(() => {   // keep the design they're on in view in the strip
    const el = stripRef.current && stripRef.current.querySelector(".here");
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [i, step]);
  const progress = () => (
    <div className="pt-strip" role="group" aria-label="All designs" ref={stripRef}>
      {pages.map((x, k) => {
        const first = inOrder(x)[0] || baseOf(x);   // the first product they picked, in the usual order
        const src = (pic(x, first) || pic(x, baseOf(x)) || x.products[0] || {}).url;
        const a = react[x.letter];
        return (
          <button type="button" key={x.letter} className={`pt-strip-item ${a || "none"}${step === "look" && k === i ? " here" : ""}`}
            aria-label={`${names[k]}, ${ANSWER_WORD[a] || "not answered"}`} aria-current={step === "look" && k === i ? "true" : undefined}
            onClick={() => { setStep("look"); go(k); }}>
            {src ? <img src={src} alt="" loading="lazy" onError={() => picFailed(src)} /> : <span className="pt-bone" />}
            <span className="pt-strip-name">{names[k]}</span>
            <span className="pt-strip-answer">{ANSWER_WORD[a] || "To do"}</span>
          </button>
        );
      })}
    </div>
  );
  const Bone = ({ pg, p }) => <div className="pt-bone">{p}: proof needed. We'll draw {names[pages.indexOf(pg)]} on it for you.</div>;

  if (sent) {
    return (
      <div className="pt-flow">
        <p className="pt-flow-note">
          <b>Preview only: nothing was sent.</b> Previews never send. To test for real, sign in as the customer. This is what JR &amp; Co. would get:
        </p>
        <section className="pt-page-card">
          <h3 className="pt-page-name">{sent.action === "approve" ? `Approved ${d.number}, ${pieces} pieces` : `Changes asked on ${d.number} (not an order yet)`}</h3>
          <ul className="pt-sent-list">
            {sent.items.map((x, k) => (
              <li key={k}>
                {names[pages.findIndex((q) => q.letter === x.letter)]}, {prodLabel(x.product)}:{" "}
                {x.reaction === "drop" ? "not for us" : x.reaction === "change" ? `change "${x.note}"${x.qty ? `, ${x.qty} pcs` : ""}` : `${x.qty} pcs as is`}
              </li>
            ))}
          </ul>
          {sent.reason ? <p className="pt-meta">For {sent.reason}</p> : null}
          {sent.note ? <p className="pt-meta" style={{ whiteSpace: "pre-line" }}>{sent.note}</p> : null}
        </section>
        <button type="button" className="pt-btn" onClick={() => setSent(null)}>
          Back to the order
        </button>
      </div>
    );
  }

  if (step === "look") {
    const pg = pages[i];
    const on = picked(pg);
    const big = on[on.length - 1];
    const side = on.slice(0, -1).reverse();
    const r = react[pg.letter];
    return (
      <div className="pt-flow pt-flow-look">
        <div className="pt-flow-top">
          <button type="button" className="pt-link pt-back" onClick={i ? () => go(i - 1) : onBack}>
            {i ? "Back" : "All designs"}
          </button>
          <span className="pt-flow-count">
            {i + 1} of {pages.length}
            <small>{unanswered.length ? `, ${pages.length - unanswered.length} answered` : ", all answered"}</small>
          </span>
          <button type="button" className="pt-link" onClick={() => (unanswered.length ? next() : setStep("order"))}>
            {unanswered.length ? "Skip" : "Your order"}
          </button>
        </div>
        {progress()}
        {flash ? <p className="pt-flow-note">{flash}</p> : null}
        <div className="pt-look">
          <div className="pt-look-stage"
            onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
            onTouchEnd={(e) => {
              const dx = e.changedTouches[0].clientX - (touch.current || 0);
              if (Math.abs(dx) > 70) dx < 0 ? next() : go(i - 1);
            }}>
            <figure className="pt-look-main">
              <figcaption>{big}</figcaption>
              {pic(pg, big) ? <SwapImg src={pic(pg, big).url} alt={`${names[i]} on a ${big}`} /> : <Bone pg={pg} p={big} />}
            </figure>
            {side.length ? (
              <div className="pt-look-side">
                {productsOf(pg).filter((p) => side.includes(p)).map((p) => (
                  <button type="button" key={p} className="pt-look-thumb" onClick={() => bringUp(pg, p)} title={`Show the ${p} big`}>
                    <span><i aria-hidden="true">✓</i>{prodLabel(p)}</span>
                    {pic(pg, p) ? <img src={pic(pg, p).url} alt="" /> : <div className="pt-bone pt-bone-small">Proof needed</div>}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="pt-look-panel">
            <h2 className="pt-flow-name">{names[i]}</h2>
            {(threads[pg.letter] || []).length ? null : askedBefore[pg.letter] ? <p className="pt-look-asked">Updated. You asked: "{askedBefore[pg.letter]}"</p> : null}
            <Thread number={d.number} letter={pg.letter} threads={threads} preview={preview} onThreads={setThreads} />
            <h3 className="pt-look-step"><b>1</b> See it on<small>Tap to add or remove</small></h3>
            <div className="pt-look-products">
              {productsOf(pg).map((p) => (
                <button type="button" key={p} disabled={!can(pg, p)} aria-pressed={on.includes(p)}
                  title={can(pg, p) ? (pic(pg, p) ? "" : "We'll draw this for you") : "This design doesn't go on this product"}
                  className={`pt-sq${on.includes(p) ? " on" : ""}`} onClick={() => tapProduct(pg, p)}>
                  {on.includes(p) ? <i aria-hidden="true">✓</i> : null}
                  {prodLabel(p)}
                </button>
              ))}
            </div>
            <h3 className="pt-look-step"><b>2</b> What do you think?</h3>
            <div className="pt-look-answers">
              {ANSWERS.map((o) => (
                <button type="button" key={o.v} className={`pt-sq pt-sq-big${r === o.v ? " on" : ""}`} aria-pressed={r === o.v} onClick={() => answer(o.v)}>
                  {o.label}
                </button>
              ))}
            </div>
            {r === "change" ? (
              <AutoText inputRef={noteBox} value={notes[pg.letter] || ""} label="Your changes"
                placeholder="What would you like changed? Colors, logo size, a different leather..."
                onChange={(v) => setNotes((n) => ({ ...n, [pg.letter]: v }))} />
            ) : null}
            <h3 className="pt-look-step"><b>3</b> {r ? "On to the next one" : "Pick an answer, then go on"}</h3>
            <button type="button" className="pt-sq pt-sq-big pt-sq-go" disabled={!r} onClick={next}>
              {i < pages.length - 1 || unanswered.length ? "Next design" : "See my order"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const row = (pg) => {
    const k = pages.indexOf(pg), v = react[pg.letter], counts = v === "love" || v === "change";
    const on = inOrder(pg);
    const addable = pg.shape ? [] : productsOf(pg).filter((p) => can(pg, p) && !on.includes(p));   // a custom shape stays on its one product
    return (
      <section className={`pt-ord-row ring-${v || "none"}`} key={pg.letter}>
        <div className="pt-ord-head">
          <h3>{names[k]}</h3>
          <span className="pt-ord-answer">{ANSWER_WORD[v] || "No answer yet"}</span>
          <button type="button" className="pt-link" onClick={() => { setStep("look"); go(k); }}>
            Look again
          </button>
        </div>
        <div className="pt-ord-body">
          <div className="pt-ord-cells">
            {on.map((p) => (
              <div className="pt-ord-cell" key={p}>
                <span className="pt-ord-prod">{prodLabel(p)}</span>
                {pic(pg, p) ? <img src={pic(pg, p).url} alt={`${names[k]} on a ${prodLabel(p)}`} /> : <div className="pt-bone">{prodLabel(p)} proof needed</div>}
                {counts ? (
                  <Qty value={(qty[pg.letter] || {})[p] || ""} min={ruleOf(pg).each} label={`How many ${prodLabel(p)}`} onChange={(t) => setN(pg, p, t)} />
                ) : null}
                {counts && on.length > 1 ? (
                  <button type="button" className="pt-link" onClick={() => tapProduct(pg, p)}>
                    Remove
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          {counts && addable.length ? (
            <select className="pt-input pt-sq-select" value="" aria-label="Add a product" onChange={(e) => e.target.value && tapProduct(pg, e.target.value)}>
              <option value="">Add a product</option>
              {addable.map((p) => (
                <option key={p} value={p}>{`${prodLabel(p)}${pic(pg, p) ? "" : " (we'll draw it)"}`}</option>
              ))}
            </select>
          ) : null}
          {counts ? (
            (() => {
              const lines = (v === "love" ? loveLines : changeLines).filter((x) => x.pg === pg);
              const sum = lines.reduce((n, x) => n + x.n, 0);
              const bad = sum > 0 || v === "love" ? shortOf(pg, lines) : null;
              return (
                <>
                  <p className={`pt-ord-rule${bad ? " short" : sum ? " ok" : ""}`}>
                    {ruleText(pg)}{isCustom(pg) && !pg.anyQty && !pg.shape ? " (custom design)" : ""}. {sum ? `${sum} so far.` : ""}
                  </p>
                  {bad && splitNote(pg) ? <p className="pt-ord-split">{splitNote(pg)}</p> : null}
                </>
              );
            })()
          ) : null}
          {v === "change" ? (
            <AutoText value={notes[pg.letter] || ""} label={`Changes for ${names[k]}`} placeholder="What would you like changed?"
              onChange={(t) => setNotes((n) => ({ ...n, [pg.letter]: t }))} />
          ) : null}
        </div>
      </section>
    );
  };

  return (
    <div className="pt-flow pt-flow-order">
      <div className="pt-flow-top">
        <button type="button" className="pt-link pt-back" onClick={() => { setStep("look"); window.scrollTo(0, 0); }}>
          Back to the designs
        </button>
      </div>
      {progress()}
      <h2 className="pt-flow-name">Your order</h2>
      <Thread number={d.number} letter="" threads={threads} preview={preview} onThreads={setThreads} />
      <p className="pt-meta">
        {R.flexible
          ? `At least ${R.product} of each product.`
          : R.product <= 1 && R.customProduct <= 1 ? `At least ${Math.min(R.design, R.customDesign)} of each design, any mix of products.`
          : R.design <= R.product && R.customDesign <= R.customProduct && R.product === R.customProduct ? `At least ${R.product} of each product, on any design.`
          : `At least ${R.product} of each product and ${R.design} of a design. Custom designs: ${R.customDesign > R.customProduct ? `at least ${R.customProduct} of each product and ${R.customDesign} in total` : `at least ${R.customProduct}`}.`}{" "}
        Tap Look again on any design to change your answer.
      </p>
      {[...group("love"), ...group("change"), ...group("maybe")].map(row)}
      {unanswered.map(row)}
      {group("no").length ? (
        <div className="pt-ord-nope">
          <span className="pt-addon-label">Not for us</span>
          {group("no").map((pg) => (
            <button type="button" key={pg.letter} onClick={() => { setStep("look"); go(pages.indexOf(pg)); }}>
              <img src={(pic(pg, baseOf(pg)) || {}).url} alt="" />
              {names[pages.indexOf(pg)]}
            </button>
          ))}
        </div>
      ) : null}
      {hasChanges && !unanswered.length ? (
        <p className="pt-flow-note">
          You asked for changes{asked.length ? " or a product that needs a proof" : ""}, so this goes to JR &amp; Co. as changes first, with your
          quantities. When the new version is ready you'll approve and order from here.
        </p>
      ) : null}
      <section className="pt-page-card pt-turn">
        <h3 className="pt-page-name">Is our normal turnaround ({TURNAROUND}) OK for this order?</h3>
        <div className="pt-turn-pick">
          <button type="button" className={`pt-sq pt-sq-big${turn === "normal" ? " on" : ""}`} onClick={() => setTurn("normal")}>
            Yes, normal turnaround
          </button>
          <button type="button" className={`pt-sq pt-sq-big${turn === "sooner" ? " on" : ""}`} onClick={() => setTurn("sooner")}>
            No, I need it sooner
          </button>
        </div>
        {turn === "sooner" ? (
          <label className="pt-qty">
            <span>The date you need it by</span>
            <input className="pt-input" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            <small className="pt-meta">We'll do our best and confirm the date with you. Expedite fees may apply.</small>
          </label>
        ) : null}
        <span className="pt-addon-label">What's it for? (optional)</span>
        <div className="pt-turn-for">
          {ORDER_REASONS.map((x) => (
            <button type="button" key={x} className={`pt-sq${reason === x ? " on" : ""}`} onClick={() => setReason(reason === x ? "" : x)}>
              {x}
            </button>
          ))}
        </div>
        {reason === "Other" ? <AutoText value={other} onChange={setOther} label="What it's for" placeholder="What's it for? (optional)" /> : null}
        <span className="pt-addon-label">Anything else we should know about your order?</span>
        <AutoText value={note} onChange={setNote} label="Anything else we should know about your order?" placeholder="Optional" />
        <ErrorLine error={error} />
      </section>
      <div className="pt-flow-bar">
        <span>
          {unanswered.length
            ? `${unanswered.length} still to answer`
            : `${group("love").length} to order${pieces ? `, ${pieces} pieces` : ""}${group("change").length ? `, ${group("change").length} to change` : ""}`}
        </span>
        <button type="button" className={`pt-btn${state.off ? " pt-btn-off" : ""}`} disabled={busy} onClick={send}>
          {state.label}
        </button>
      </div>
    </div>
  );
}

function DesignReview({ d, onBack, onSaved }) {
  const [sel, setSel] = useState(() => startChoices(d));
  const [neededBy, setNeededBy] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [zoom, setZoom] = useState(null);
  const { busy, error, setError, run } = useSubmit();
  const done = d.status === "approved" || d.status === "ordered";
  const allProducts = [...new Set(d.pages.flatMap((pg) => pg.products.map((x) => x.product)))];
  const askList = allProducts.length > 1 ? allProducts : ASK_PRODUCTS;

  const edit = (letter, product, patch) =>
    setSel((s) => ({ ...s, [letter]: s[letter].map((x) => (x.product === product ? { ...x, ...patch } : x)) }));
  const add = (letter, product, asked) =>
    setSel((s) => ({ ...s, [letter]: [...s[letter], { product, reaction: "", qty: "", note: "", asked: !!asked }] }));
  const remove = (letter, product) => setSel((s) => ({ ...s, [letter]: s[letter].filter((x) => x.product !== product) }));

  // Nothing is picked until they choose; typing a quantity counts as Keep. Untouched designs aren't sent.
  const items = d.pages
    .flatMap((pg) => (sel[pg.letter] || []).map((x) => ({ ...x, letter: pg.letter, reaction: x.reaction || (Number(x.qty) ? "love" : "") })))
    .filter((x) => x.reaction || x.note.trim());
  const kept = items.filter((x) => x.reaction === "love" || x.reaction === "change");
  const pieces = kept.reduce((n, x) => n + (Number(x.qty) || 0), 0);

  async function send(action) {
    setError("");
    if (action === "approve") {
      const anyQ = new Set(d.pages.filter((pg) => pg.anyQty).map((pg) => pg.letter));
      const short = kept.find((x) => (Number(x.qty) || 0) < (anyQ.has(x.letter) ? 1 : MIN_QTY));
      if (!kept.length) return setError("Tap Keep, or type how many, on what you'd like to order.");
      if (short) return setError(`Add a quantity of at least ${MIN_QTY} for ${prodLabel(short.product)}.`);
    } else if (!note.trim() && !items.some((x) => x.note.trim() || x.reaction === "change" || x.reaction === "drop")) {
      return setError("Tell us what you'd like changed: tap Change on a product, or write a note at the bottom.");
    }
    const r = await run(() =>
      api(`designs/${encodeURIComponent(d.number)}/review`, {
        method: "POST",
        body: { action, note, neededBy, reason, items: items.map((x) => ({ ...x, reaction: x.reaction || "change", qty: Number(x.qty) || 0 })) },
      })
    );
    if (r) onSaved(r.designs, action);
  }

  return (
    <div className="pt-review">
      <button type="button" className="pt-link pt-back" onClick={onBack}>
        All designs
      </button>
      <p className="pt-meta pt-review-meta">
        <span className={`pt-badge pt-badge-${d.status}`}>{STATUS[d.status] || d.status}</span> Sent {when(d.updated)}.{" "}
        <a href={d.proofUrl} target="_blank" rel="noopener noreferrer">
          Open the full proof
        </a>
      </p>
      {!done ? (
        <p className="pt-review-help">
          Tap a product to see this design on it. Keep what you like, ask for changes, and add how many you want.
        </p>
      ) : null}

      {d.pages.map((pg) => {
        const chosen = sel[pg.letter] || [];
        const pic = (product) => pg.products.find((x) => x.product === product);
        const notYet = pg.products.filter((x) => !chosen.some((c) => c.product === x.product));
        const askable = pg.products.length <= 1 ? askList.filter((p) => !chosen.some((c) => c.product === p) && !pic(p)) : [];
        return (
          <section className="pt-page-card" key={pg.letter}>
            <h3 className="pt-page-name">{pg.name || `Design ${pg.letter}`}</h3>
            <div className="pt-tiles">
              {chosen.map((c) => {
                const p = pic(c.product);
                return (
                  <div className={`pt-tile${c.reaction === "drop" ? " pt-tile-off" : ""}${c.reaction === "love" || (!c.reaction && Number(c.qty)) ? " pt-tile-on" : ""}`} key={c.product}>
                    <button type="button" className="pt-tile-pic" onClick={() => p && setZoom(p)} aria-label={`See ${c.product} larger`}>
                      {p ? <img src={p.url} alt={`${pg.name} on a ${c.product}`} loading="lazy" onError={() => picFailed(p.url)} /> : <span>We'll draw this one for you</span>}
                    </button>
                    <div className="pt-tile-head">
                      <b>{prodLabel(c.product)}</b>
                      {!done && !(p && p.base) ? (
                        <button type="button" className="pt-link pt-tile-x" onClick={() => remove(pg.letter, c.product)} aria-label={`Take off ${c.product}`}>
                          Remove
                        </button>
                      ) : null}
                    </div>
                    {!done ? (
                      <>
                        <div className="pt-seg" role="group" aria-label={`${c.product} choice`}>
                          {CHOICES.map((o) => (
                            <button
                              type="button"
                              key={o.v}
                              className={c.reaction === o.v ? "on" : ""}
                              aria-pressed={c.reaction === o.v}
                              onClick={() => edit(pg.letter, c.product, { reaction: c.reaction === o.v ? "" : o.v })}
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                        {c.reaction !== "drop" ? (
                          <label className="pt-qty">
                            <span>How many</span>
                            <input
                              className="pt-input"
                              inputMode="numeric"
                              placeholder={pg.anyQty ? "Any amount" : `${MIN_QTY} or more`}
                              value={c.qty}
                              onChange={(e) => edit(pg.letter, c.product, { qty: e.target.value.replace(/[^0-9]/g, "") })}
                            />
                          </label>
                        ) : null}
                        {c.reaction === "change" || c.note ? (
                          <textarea
                            className="pt-input pt-textarea pt-tile-note"
                            rows={2}
                            placeholder="What should we change?"
                            value={c.note}
                            onChange={(e) => edit(pg.letter, c.product, { note: e.target.value })}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {!done && (notYet.length || askable.length) ? (
              <div className="pt-addon">
                <span className="pt-addon-label">See it on</span>
                {notYet.map((x) => (
                  <button type="button" className="pt-chip" key={x.product} onClick={() => add(pg.letter, x.product)}>
                    {prodLabel(x.product)}
                  </button>
                ))}
                {askable.map((product) => (
                  <button type="button" className="pt-chip pt-chip-ask" key={product} onClick={() => add(pg.letter, product, true)}>
                    {prodLabel(product)}
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}

      {!done ? (
        <section className="pt-page-card pt-finish">
          <div className="pt-finish-row">
            <label className="pt-qty">
              <span>Needed by</span>
              <input className="pt-input" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            </label>
            <div>
              <span className="pt-addon-label">For</span>
              <div className="pt-addon">
                {REASONS.map((r) => (
                  <button type="button" key={r} className={`pt-chip${reason === r ? " on" : ""}`} aria-pressed={reason === r} onClick={() => setReason(reason === r ? "" : r)}>
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <label className="pt-qty">
            <span>Anything else</span>
            <textarea className="pt-input pt-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="pt-total">
            {kept.length ? `${kept.length} product${kept.length === 1 ? "" : "s"}${pieces ? `, ${pieces} pieces` : ""}` : "Nothing picked yet"}
          </p>
          <ErrorLine error={error} />
          <div className="pt-design-actions">
            <button type="button" className="pt-btn pt-btn-quiet" disabled={busy} onClick={() => send("changes")}>
              Send changes
            </button>
            <button type="button" className="pt-btn" disabled={busy} onClick={() => send("approve")}>
              Approve and order
            </button>
          </div>
          <p className="pt-meta">Approving sends us your order. We confirm the details with you before anything starts.</p>
        </section>
      ) : d.details && d.details.items && d.details.items.length ? (
        <section className="pt-page-card">
          <h3 className="pt-page-name">What you sent us</h3>
          <ul className="pt-sent-list">
            {d.details.items.map((x, i) => (
              <li key={i}>
                {x.design ? `${x.design}, ` : ""}
                {prodLabel(x.product)}: {x.reaction === "drop" ? "not for us" : `${x.qty} pcs`}
                {x.note ? `. "${x.note}"` : ""}
              </li>
            ))}
          </ul>
          {d.details.neededBy ? <p className="pt-meta">Needed by {when(d.details.neededBy)}{d.details.reason ? ` for ${d.details.reason}` : ""}</p> : null}
        </section>
      ) : null}

      {zoom ? (
        <Modal title={prodLabel(zoom.product)} onClose={() => setZoom(null)}>
          <img className="pt-zoom" src={zoom.url} alt={zoom.product} />
        </Modal>
      ) : null}
    </div>
  );
}

function Designs({ me, onMe }) {
  const [designs, setDesigns] = useState(null);
  const [needInfo, setNeedInfo] = useState(false);
  const [open, setOpen] = useState(null);
  const [flash, setFlash] = useState("");
  const [asking, setAsking] = useState(null);
  const [note, setNote] = useState("");
  const { busy, error, setError, run } = useSubmit();

  useEffect(() => {
    api("designs").then((r) => {
      setDesigns(r.designs);
      let want = "";
      try { want = sessionStorage.getItem(OPEN_KEY) || ""; sessionStorage.removeItem(OPEN_KEY); } catch (_) {}
      if (want && r.designs.some((x) => x.number === want)) setOpen(want);   // came from the Studio's QR code
    }).catch((e) => {
      setDesigns([]);
      setError(e.message);
    });
  }, [setError]);

  // a page left open while a design was re-saved: new picture links when one fails, and when they come back to the tab
  useEffect(() => {
    let last = Date.now();
    const again = () => api("designs").then((r) => setDesigns(r.designs)).catch(() => {});
    const back = () => { if (document.visibilityState === "visible" && Date.now() - last > 60000) { last = Date.now(); again(); } };
    window.addEventListener("pt-stale-pictures", again);
    document.addEventListener("visibilitychange", back);
    return () => { window.removeEventListener("pt-stale-pictures", again); document.removeEventListener("visibilitychange", back); };
  }, []);

  // Log each open for JR & Co. (a preview of the portal doesn't count)
  useEffect(() => {
    if (!open || (me && me.preview)) return;
    api(`designs/${encodeURIComponent(open)}/opened`, { method: "POST", body: {} }).catch(() => {});
  }, [open, me]);

  async function review(number, action, text) {
    const r = await run(() => api(`designs/${encodeURIComponent(number)}/review`, { method: "POST", body: { action, note: text || "" } }));
    if (r) {
      setDesigns(r.designs);
      setAsking(null);
      setNote("");
    }
  }

  if (designs === null) return <LoadingCards label="Loading your designs" />;
  const opened = open && designs.find((x) => x.number === open);
  if (opened) {
    // the one-design-at-a-time review; designs already approved or ordered (and old proofs without pages) keep the summary view
    const done = opened.status === "approved" || opened.status === "ordered";
    const Review = !done && opened.pages && opened.pages.length ? ReviewFlow : DesignReview;
    return (
      <Review
        preview={!!me.preview}
        clubId={me.club.id}
        minRules={me.club.minRules}
        d={opened}
        onBack={() => setOpen(null)}
        onSaved={(list, action) => {
          setDesigns(list);
          setOpen(null);
          if (action === "approve" && me.club.needsAccount) {
            setNeedInfo(true);
            return;
          }
          setFlash(action === "approve" ? "Sent. We'll confirm your order with you shortly." : "Sent. We'll update the design and it'll show up here again.");
        }}
      />
    );
  }
  const waiting = me.club.needsAccount && designs.some((d) => d.details && d.details.waitingOnAccount);
  if (needInfo && me.club.needsAccount && !me.preview) {
    return (
      <OrderAccount
        me={me}
        onBack={() => setNeedInfo(false)}
        onMe={(m) => {
          setNeedInfo(false);
          setFlash("Thank you. Your order is in. We'll confirm it with you shortly.");
          api("designs").then((r) => setDesigns(r.designs)).catch(() => {});
          onMe(m);
        }}
      />
    );
  }
  if (!designs.length) {
    return (
      <>
        <div className="pt-empty-state">
          No designs yet. When JR &amp; Co. sends you designs for {me.club.name}, they'll show up here for you to review and approve.
        </div>
        <ErrorLine error={error} />
      </>
    );
  }
  return (
    <>
      {flash ? <p className="pt-flash">{flash}</p> : null}
      {waiting ? (
        <div className="pt-flash">
          Your approved order needs your shipping, billing and tax details before we can start.{" "}
          <button type="button" className="pt-btn pt-btn-small" onClick={() => setNeedInfo(true)}>
            Finish my order
          </button>
        </div>
      ) : null}
      <div className="pt-designs">
        {designs.map((d) => {
          const done = d.status === "approved" || d.status === "ordered";
          const pages = d.pages && d.pages.length;
          return (
            <article className="pt-design" key={d.number}>
              {pages ? (
                <button type="button" className="pt-design-pic" onClick={() => { setFlash(""); setOpen(d.number); }} aria-label="Review this design">
                  {d.thumbUrl ? <img src={d.thumbUrl} alt="Design preview" loading="lazy" /> : <span>{d.count} designs</span>}
                </button>
              ) : (
                <a className="pt-design-pic" href={d.proofUrl} target="_blank" rel="noopener noreferrer" aria-label={`View proofs for ${d.number}`}>
                  {d.thumbUrl ? <img src={d.thumbUrl} alt={`Design ${d.number}`} loading="lazy" /> : <span>{d.number}</span>}
                </a>
              )}
              <div className="pt-design-body">
                <div className="pt-design-head">
                  <h2 className="pt-design-no">{d.number}</h2>
                  <span className={`pt-badge pt-badge-${d.status}`}>{STATUS[d.status] || d.status}</span>
                </div>
                <p className="pt-meta">
                  {d.count} design{d.count === 1 ? "" : "s"}, updated {when(d.updated)}
                  {d.reviewedBy && d.status !== "waiting" && d.status !== "updated" ? `. ${STATUS[d.status]} by ${d.reviewedBy}` : ""}
                </p>
                {d.status === "changes" && d.note ? <p className="pt-design-note">{d.note}</p> : null}
                {d.status === "updated" && d.earlierRequests.length ? (
                  <p className="pt-meta">You asked: {d.earlierRequests[d.earlierRequests.length - 1].note}</p>
                ) : null}
                <div className="pt-design-actions">
                  {pages ? (
                    <button type="button" className="pt-btn pt-btn-small" onClick={() => { setFlash(""); setOpen(d.number); }}>
                      {done ? "See what you ordered" : "Review and order"}
                    </button>
                  ) : (
                    <a className="pt-btn pt-btn-small pt-btn-quiet" href={d.proofUrl} target="_blank" rel="noopener noreferrer">
                      View proofs
                    </a>
                  )}
                  {!done && !pages ? (
                    <>
                      <button type="button" className="pt-btn pt-btn-small" disabled={busy} onClick={() => review(d.number, "approve")}>
                        Approve
                      </button>
                      <button type="button" className="pt-btn pt-btn-small pt-btn-quiet" disabled={busy} onClick={() => setAsking(d.number)}>
                        Request changes
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <ErrorLine error={error} />
      {asking ? (
        <Modal title={`Changes for ${asking}`} onClose={() => setAsking(null)}>
          <p>Tell us what you'd like different. We'll update the design and it'll show up here again for you to approve.</p>
          <textarea className="pt-input pt-textarea" rows={5} value={note} onChange={(e) => setNote(e.target.value)} aria-label="What you'd like changed" autoFocus />
          <ErrorLine error={error} />
          <div className="pt-row" style={{ marginTop: 16 }}>
            <button type="button" className="pt-btn pt-btn-small pt-btn-quiet" onClick={() => setAsking(null)}>
              Cancel
            </button>
            <button type="button" className="pt-btn pt-btn-small" disabled={busy || !note.trim()} onClick={() => review(asking, "changes", note)}>
              Send request
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

// Orders start loading the moment the dashboard opens, so they're usually ready by the time someone taps
// Open orders or Past orders. Kept for a minute, and shared by both screens.
let ordersCache = null;   // { at, promise }
function loadOrders(fresh) {
  if (!fresh && ordersCache && Date.now() - ordersCache.at < 60000) return ordersCache.promise;
  const promise = api("orders");
  ordersCache = { at: Date.now(), promise };
  promise.catch(() => { ordersCache = null; });
  return promise;
}

export function LoadingCards({ label }) {
  return (
    <div className="pt-loading" role="status" aria-live="polite">
      <p className="pt-loading-label">
        <span className="pt-spinner" aria-hidden="true" /> {label}
      </p>
      {[0, 1, 2].map((i) => (
        <div className="pt-order pt-skeleton" key={i} aria-hidden="true">
          <div className="pt-order-pic" />
          <div className="pt-order-body">
            <span className="pt-skel-line w60" />
            <span className="pt-skel-line w40" />
            <span className="pt-skel-line w50" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Orders({ me, which }) {
  const [orders, setOrders] = useState(null);
  const [again, setAgain] = useState(null);
  const [big, setBig] = useState(null);   // the order whose picture is enlarged
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState("");
  const { busy, error, setError, run } = useSubmit();

  useEffect(() => {
    loadOrders().then(setOrders).catch((e) => {
      setOrders({ open: [], past: [] });
      setError(e.message);
    });
  }, [setError]);

  function startReorder(o) {
    setAgain(o);
    setQty(String(o.quantity || ""));
    setNote("");
    setSent("");
    setError("");
  }

  async function sendReorder() {
    const r = await run(() => api(`orders/${encodeURIComponent(again.number)}/reorder`, { method: "POST", body: { quantity: qty, note } }));
    if (r) {
      setSent(again.number);
      setAgain(null);
    }
  }

  if (orders === null) return <LoadingCards label="Loading your orders" />;
  const list = orders[which] || [];
  if (!list.length) {
    return (
      <>
        <div className="pt-empty-state">
          {which === "open"
            ? `No open orders for ${me.club.name} right now. When you place an order, you can follow it here.`
            : `No past orders yet. Once an order ships, it shows up here and you can reorder it in one tap.`}
        </div>
        <ErrorLine error={error} />
      </>
    );
  }
  return (
    <>
      {sent ? <p className="pt-flash">Reorder sent. Justin will confirm the details with you.</p> : null}
      <div className="pt-orders">
        {list.map((o) => (
          <article className={`pt-order${o.imageUrl ? "" : " pt-order-nopic"}`} key={o.number}>
            {o.imageUrl ? (
              <button type="button" className="pt-order-pic" onClick={() => setBig(o)} aria-label={`Enlarge ${o.design || o.product}`}>
                <img src={o.imageUrl} alt={o.design || o.product} loading="lazy" />
              </button>
            ) : null}
            <div className="pt-order-body">
              <div className="pt-design-head">
                <h2 className="pt-order-name">{o.design || o.product}</h2>
                <span className={`pt-badge pt-badge-${o.status === "shipped" ? "approved" : "waiting"}`}>
                  {o.status === "shipped" ? "Shipped" : o.status === "ordered" ? "Ordered" : "In production"}
                </span>
              </div>
              <p className="pt-meta">
                {[o.design ? o.product : "", o.quantity ? `${o.quantity} pcs` : ""].filter(Boolean).join(", ")}
              </p>
              <p className="pt-meta">
                {o.date ? `Ordered ${when(o.date)}` : ""}
                {o.status === "shipped" && o.shipDate ? `${o.date ? ". " : ""}Shipped ${when(o.shipDate)}` : ""}
              </p>
              {o.status === "shipped" ? (
                <div className="pt-design-actions">
                  <button type="button" className="pt-btn pt-btn-small" onClick={() => startReorder(o)}>
                    Reorder
                  </button>
                </div>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      <ErrorLine error={error} />
      {big ? (
        <div className="pt-modal-back" onClick={() => setBig(null)}>
          <div className="pt-modal pt-modal-pic" role="dialog" aria-modal="true" aria-label={big.design || big.product} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pt-modal-x" onClick={() => setBig(null)} aria-label="Close">×</button>
            <img src={big.imageUrl} alt={big.design || big.product} />
            <div className="pt-modal-pic-foot">
              <div>
                <h2>{big.design || big.product}</h2>
                <p className="pt-meta">{[big.design ? big.product : "", big.quantity ? `${big.quantity} pcs` : "", big.date ? `ordered ${when(big.date)}` : ""].filter(Boolean).join(", ")}</p>
              </div>
              {big.status === "shipped" ? (
                <button type="button" className="pt-btn pt-btn-small" onClick={() => { const o = big; setBig(null); startReorder(o); }}>Reorder</button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {again ? (
        <Modal title={`Reorder ${again.design || again.product}`} onClose={() => setAgain(null)}>
          <p>
            Same design you ordered{again.date ? ` on ${when(again.date)}` : ""}{again.quantity ? `, ${again.quantity} pieces last time` : ""}. We'll confirm
            pricing and timing with you before anything starts.
          </p>
          <Field label="How many">
            <input className="pt-input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))} autoFocus />
          </Field>
          <Field label="Anything to change?" hint="Optional. New colors, a date you need them by, and so on.">
            <textarea className="pt-input pt-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <ErrorLine error={error} />
          <div className="pt-row" style={{ marginTop: 16 }}>
            <button type="button" className="pt-btn pt-btn-small pt-btn-quiet" onClick={() => setAgain(null)}>
              Cancel
            </button>
            <button type="button" className="pt-btn pt-btn-small" disabled={busy || !Number(qty)} onClick={sendReorder}>
              Send reorder
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function LogoGrid({ me, onMe }) {
  const club = me.club;
  const { busy, error, run } = useSubmit();
  async function choose(id) {
    const r = await run(() => api("club/logo/primary", { method: "POST", body: { logoId: id } }));
    if (r) onMe(r.me);
  }
  return (
    <>
      <div className="pt-logos">
        {(club.logos || []).map((l) => (
          <button type="button" key={l.id} className={`pt-logo-tile${l.id === club.primaryLogo ? " is-on" : ""}`} onClick={() => choose(l.id)} disabled={busy} title={l.name}>
            <img src={l.url} alt={l.name} />
            {l.id === club.primaryLogo ? <span className="pt-logo-tag">Main</span> : null}
          </button>
        ))}
      </div>
      <ErrorLine error={error} />
    </>
  );
}

function Logos({ me, onMe }) {
  const { busy, error, run } = useSubmit();
  async function add(list) {
    let latest = null;
    for (const item of list) {
      latest = await run(() => api("club/logo", { method: "POST", body: item }));
      if (!latest) break;
    }
    if (latest) onMe(latest.me);
  }
  return (
    <>
      <p className="pt-lede" style={{ margin: "0 0 20px" }}>
        Tap a logo to make it your main one. It shows at the top of your portal.
      </p>
      {(me.club.logos || []).length ? <LogoGrid me={me} onMe={onMe} /> : <div className="pt-empty-state">No logos yet. Add one below.</div>}
      <div style={{ marginTop: 20 }}>
        <LogoPicker logos={[]} onAdd={add} onRemove={() => {}} />
      </div>
      {busy ? <p className="pt-note">Uploading</p> : null}
      <ErrorLine error={error} />
    </>
  );
}

function Team({ me }) {
  const [members, setMembers] = useState(null);
  const [email, setEmail] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState("");
  const { busy, error, run } = useSubmit();

  const load = useCallback(() => {
    api("club/members").then((r) => setMembers(r.members)).catch(() => setMembers([]));
  }, []);
  useEffect(load, [load]);

  async function invite() {
    setConfirming(false);
    const r = await run(() => api("club/invite", { method: "POST", body: { email } }));
    if (r) {
      setNote(r.needsApproval ? `We'll confirm ${email} and email them once they're approved.` : `${email} is in. We emailed them a link.`);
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
    <>
      {members === null ? (
        <p className="pt-note">Loading</p>
      ) : (
        <ul className="pt-people">
          {members.map((p) => (
            <li key={p.id}>
              <div>
                <b>{p.first_name ? `${p.first_name} ${p.last_name || ""}` : p.email}</b>
                <span className="pt-meta">
                  {p.role || "Hasn't signed in yet"}
                  {p.status === "pending" ? ", waiting for approval" : ""}
                  {p.status === "invited" ? ", invited" : ""}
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
      <form
        className="pt-invite"
        onSubmit={(e) => {
          e.preventDefault();
          setConfirming(true);
        }}
      >
        <input className="pt-input" type="email" placeholder="Coworker's email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Coworker's email" />
        <button className="pt-btn pt-btn-small" disabled={busy || !email.trim()}>
          Add
        </button>
      </form>
      <ErrorLine error={error} />
      {note ? <p className="pt-note">{note}</p> : null}
      {confirming ? (
        <Modal title="Add someone to your club" onClose={() => setConfirming(false)}>
          <p>
            By adding {email}, you're giving them the authority to make buying decisions on behalf of {me.club.name}.
          </p>
          <div className="pt-row">
            <button type="button" className="pt-btn pt-btn-small pt-btn-quiet" onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button type="button" className="pt-btn pt-btn-small" onClick={invite}>
              Add them
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function ClubDetails({ me, onMe }) {
  const c = me.club;
  const acct = c.account || {};
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ ...acct });
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    const keys = ["shipAddr1", "shipAddr2", "shipAddr3", "city", "state", "zip", "shipEmail", "shipPhone", "billPhone", "billEmail1", "billEmail2", "billEmail3"];
    const account = {};
    keys.forEach((k) => (account[k] = f[k] || ""));
    const r = await run(() => api("club/update", { method: "POST", body: { account } }));
    if (r) {
      onMe(r.me);
      setSaved(true);
      setOpen(false);
    }
  }

  const ship = [acct.shipAddr1, acct.shipAddr2, acct.shipAddr3].filter(Boolean).join(", ");
  const town = [acct.city, [acct.state, acct.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const billEmails = [acct.billEmail1, acct.billEmail2, acct.billEmail3].filter(Boolean).join(", ");
  const pay = (me.options.payment.find((p) => p.value === acct.paymentPreference) || {}).label;

  if (!open) {
    return (
      <>
        {ship ? (
          <dl className="pt-details">
            <dt>Ships to</dt>
            <dd>{ship}, {town}</dd>
            <dt>Shipping contact</dt>
            <dd>{[acct.shipEmail, formatPhone(acct.shipPhone)].filter(Boolean).join(", ")}</dd>
            <dt>Invoices to</dt>
            <dd>{billEmails}</dd>
            <dt>Billing phone</dt>
            <dd>{formatPhone(acct.billPhone)}</dd>
            {pay ? (
              <>
                <dt>Payment</dt>
                <dd>{pay}</dd>
              </>
            ) : null}
          </dl>
        ) : (
          <div className="pt-empty-state" style={{ marginBottom: 18 }}>We have your club's account on file. Add your shipping and billing details here any time.</div>
        )}
        {saved ? <p className="pt-note">Saved. Your account is updated everywhere.</p> : null}
        <button type="button" className="pt-btn pt-btn-small pt-btn-quiet" onClick={() => setOpen(true)}>
          Edit club details
        </button>
      </>
    );
  }
  return (
    <form onSubmit={save} className="pt-form">
      <Field label="Shipping address">
        <input className="pt-input" value={f.shipAddr1 || ""} onChange={set("shipAddr1")} />
      </Field>
      <input className="pt-input" placeholder="Address line 2 (optional)" aria-label="Address line 2" value={f.shipAddr2 || ""} onChange={set("shipAddr2")} />
      <div className="pt-three">
        <input className="pt-input" placeholder="City" aria-label="City" value={f.city || ""} onChange={set("city")} />
        <StateSelect value={f.state || ""} onChange={set("state")} states={me.options.states} />
        <input className="pt-input" placeholder="ZIP" aria-label="ZIP" value={f.zip || ""} onChange={set("zip")} />
      </div>
      <div className="pt-two">
        <Field label="Shipping email">
          <input className="pt-input" type="email" value={f.shipEmail || ""} onChange={set("shipEmail")} />
        </Field>
        <Field label="Shipping phone">
          <input className="pt-input" type="tel" value={formatPhone(f.shipPhone)} onChange={set("shipPhone")} />
        </Field>
      </div>
      <div className="pt-two">
        <Field label="Billing email">
          <input className="pt-input" type="email" value={f.billEmail1 || ""} onChange={set("billEmail1")} />
        </Field>
        <Field label="Billing phone">
          <input className="pt-input" type="tel" value={formatPhone(f.billPhone)} onChange={set("billPhone")} />
        </Field>
      </div>
      <ErrorLine error={error} />
      <div className="pt-row" style={{ justifyContent: "flex-start" }}>
        <button className="pt-btn" disabled={busy}>
          {busy ? "Saving" : "Save changes"}
        </button>
        <button type="button" className="pt-link" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* The Studio's QR code: the customer sees their new designs at once; signing in (email + code) puts them on
   that company's account and opens the design to approve or order. */
function QrLanding({ token, me, onSignedIn, onMe }) {
  const navigate = useNavigate();
  const [view, setView] = useState(null);
  const [email, setEmail] = useState("");
  const [needInfo, setNeedInfo] = useState(false);   // an email we don't know: ask their name and mobile first
  const [info, setInfo] = useState({ firstName: "", lastName: "", phone: "" });
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const { busy, error, run } = useSubmit();

  useEffect(() => {
    let live = true, timer = 0;
    const load = () => api(`qr/${token}`).then((r) => {
      if (!live) return;
      if (r.pdfOnly) { window.location.replace(r.pdf); return; }
      setView(r);
      if (!r.ready) timer = setTimeout(load, 4000);   // the Studio is still sending them
    }).catch((e) => live && setView({ error: e.message }));
    load();
    return () => { live = false; clearTimeout(timer); };
  }, [token]);

  const auto = useRef(false);
  useEffect(() => {   // already signed in: skip the preview and open the designs where they can review and order
    if (!me || !view || !view.ready || view.pdfOnly || auto.current) return;
    auto.current = true;
    run(async () => { await enter(); return true; });
  }, [me, view]);   // eslint-disable-line
  const enter = async () => {
    const j = await api(`qr/${token}/join`, { method: "POST", body: {} });
    try { sessionStorage.setItem(OPEN_KEY, j.number); } catch (_) {}
    onMe(j.me);
    navigate(BASE || "/", { replace: true });
  };
  async function send(e) {
    if (e) e.preventDefault();
    const r = await run(() => api(`qr/${token}/start`, { method: "POST", body: needInfo ? { email, ...info } : { email } }));
    if (!r) return;
    if (r.needInfo) setNeedInfo(true);
    else setSent(true);
  }
  const setField = (k) => (e) => setInfo((v) => ({ ...v, [k]: e.target.value }));
  async function verify(e) {
    e.preventDefault();
    await run(async () => {
      const r = await api("auth/verify", { method: "POST", body: { email, code } });
      onSignedIn(r);
      await enter();
      return true;
    });
  }

  const head = (
    <header className="pt-bar">
      <Logo big />
    </header>
  );
  if (!view) return <div className="pt-page pt-home" data-theme={THEME}>{head}</div>;
  if (view.error || !view.ready) {
    return (
      <div className="pt-page pt-home" data-theme={THEME}>
        {head}
        <main className="pt-home-main">
          <h1 className="pt-home-title">{view.error ? "Hmm" : "Your designs are on the way"}</h1>
          <p className="pt-home-sub">{view.error || "They'll show up here in a moment."}</p>
          {view.pdf ? <a className="pt-link" href={view.pdf}>Open the PDF instead</a> : null}
        </main>
      </div>
    );
  }
  return (
    <div className="pt-page pt-home" data-theme={THEME}>
      {head}
      <main className="pt-home-main">
        <h1 className="pt-home-title">{view.club}</h1>
        <p className="pt-home-sub">Your new {view.pages.length === 1 ? "design" : `${view.pages.length} designs`} from JR &amp; Co.</p>
        <div className="pt-home-card pt-qr-card">
          <p className="pt-qr-ask">{me ? "Open them to like a design, ask for changes, or choose quantities and order." : "To like a design, ask for changes, or order, enter your email. We'll send a code, no password."}</p>
          {me ? (
            <>
              <ErrorLine error={error} />
              <button className="pt-btn" disabled={busy} onClick={() => run(async () => { await enter(); return true; })}>
                {busy ? "Opening" : "Review and order"}
              </button>
            </>
          ) : sent ? (
            <form onSubmit={verify} className="pt-form">
              <p className="pt-fine" style={{ marginTop: 0 }}>We sent a 6 digit code to {email}.</p>
              <input className="pt-input pt-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="6 digit code" autoFocus />
              <ErrorLine error={error} />
              <button className="pt-btn" disabled={busy || code.length !== 6}>{busy ? "Opening" : "Open my designs"}</button>
              <button type="button" className="pt-link" onClick={send} disabled={busy}>Send it again</button>
            </form>
          ) : (
            <form onSubmit={send} className="pt-form">
              <input className="pt-input" type="email" autoComplete="email" value={email}
                onChange={(e) => { setEmail(e.target.value); setNeedInfo(false); }}
                placeholder="Your email" aria-label="Email" required />
              {needInfo ? (
                <>
                  <p className="pt-fine" style={{ marginTop: 0 }}>Welcome. Tell us who you are and we'll send your code.</p>
                  <input className="pt-input" autoComplete="given-name" value={info.firstName} onChange={setField("firstName")}
                    placeholder="First name" aria-label="First name" required autoFocus />
                  <input className="pt-input" autoComplete="family-name" value={info.lastName} onChange={setField("lastName")}
                    placeholder="Last name" aria-label="Last name" required />
                  <input className="pt-input" type="tel" inputMode="tel" autoComplete="tel" value={info.phone} onChange={(e) => setInfo((v) => ({ ...v, phone: formatPhone(e.target.value) }))}
                    placeholder="Mobile number" aria-label="Mobile number" required />
                </>
              ) : null}
              <ErrorLine error={error} />
              <button className="pt-btn" disabled={busy || !email.trim() || (needInfo && (!info.firstName.trim() || !info.lastName.trim() || !info.phone.trim()))}>
                {busy ? "Sending" : needInfo ? "Continue" : "Review and order"}
              </button>
              <p className="pt-fine">
                {needInfo ? "No password. We'll email you a code. By continuing you agree the designs here belong to JR & Co. and are for ordering from JR & Co. only."
                  : "No password. We'll email you a code, and your designs are saved to your account."}
              </p>
            </form>
          )}
          <p className="pt-fine"><a className="pt-link" href={view.pdf}>Download the PDF</a></p>
        </div>
        <div className="pt-qr-pics">
          {view.pages.map((pg) => (
            <figure key={pg.letter} onClick={() => { const f = document.querySelector(".pt-qr-card input, .pt-qr-card .pt-btn"); if (f) { f.scrollIntoView({ behavior: "smooth", block: "center" }); f.focus({ preventScroll: true }); } }}>
              <img src={pg.url} alt={`${pg.name || "Design " + pg.letter} on the ${pg.product}`} loading="lazy" onError={() => picFailed(pg.url)} />
              <figcaption>{pg.name || `Design ${pg.letter}`}</figcaption>
            </figure>
          ))}
        </div>
      </main>
    </div>
  );
}

/* ─── app ──────────────────────────────────────────────────────────────────── */

// Justin's "Preview their portal" link carries a read-only session in the #fragment.
function takePreviewFromUrl() {
  try {
    const m = (window.location.hash || "").match(/#(?:preview|session)=([^&]+)/);   // a preview, or "Test as this customer"
    if (m) {
      setSession(decodeURIComponent(m[1]));
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      return true;
    }
  } catch (_) {}
  return false;
}
takePreviewFromUrl();
// a second preview link opened in the same tab (only the #fragment changes): switch to that club
window.addEventListener("hashchange", () => {
  if (takePreviewFromUrl()) window.location.reload();
});

export default function PortalApp() {
  const loc = useLocation();
  const navigate = useNavigate();
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(!!getSession());

  useEffect(() => {
    document.title = "JR & Co. Client Portal";
    // Load the brand typefaces on their own so a slow font server never blocks the page.
    if (!document.getElementById("pt-font")) {
      const link = document.createElement("link");
      link.id = "pt-font";
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=Assistant:wght@400;600&family=Barlow:wght@300;400;500&display=swap";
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
  const qr = qrTokenOf(loc.pathname);
  if (qr && !loading) return <QrLanding token={qr} me={me && !me.preview ? me : null} onSignedIn={onSignedIn} onMe={setMe} />;
  if (loading) {
    return (
      <div className="pt-page pt-home" data-theme={THEME}>
        <header className="pt-bar">
          <Logo big />
        </header>
      </div>
    );
  }
  if (!me) return <Home onSignedIn={onSignedIn} />;
  const props = { me, onMe: setMe, onSignOut: signOut };
  if (me.step === "profile") return <Profile {...props} />;
  if (me.step === "club") return <ClubStep {...props} />;
  if (me.step === "pending") return <Pending {...props} />;
  if (me.step === "rep") return <RepPortal {...props} />;
  return <Dashboard {...props} />;
}
