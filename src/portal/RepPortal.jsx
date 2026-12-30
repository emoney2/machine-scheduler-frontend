import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, apiUpload } from "./api";
import { Choices, ErrorLine, Field, LoadingCards, Modal, StateSelect, useSubmit, when } from "./PortalApp";

/* A sales rep's own pages in the Client Portal: their customers' open designs (view only), their customers, open
   orders, commissions and the commission archive. "+ Request new design" sits in the top bar on every page. */

const SECTIONS = [
  ["designs", "Open designs"],
  ["customers", "Customers"],
  ["orders", "Open orders"],
  ["commissions", "Commissions"],
  ["archive", "Commission archive"],
];

const DESIGN_STATUS = {
  waiting: "Waiting on the club",
  updated: "New version sent",
  approved: "Approved",
  account: "Approved, needs account details",
  changes: "Club asked for changes",
  ordered: "Ordered",
};

function money(v) {
  const n = Number(v) || 0;
  return n.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

function ago(v) {
  if (!v) return "";
  const t = new Date(v).getTime();
  if (!t) return "";
  const days = Math.floor((Date.now() - t) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return when(v);
}

function useLoad(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    return api(path)
      .then(setData)
      .catch((e) => {
        setError(e.message);
        setData((d) => d || {});
      });
  }, [path]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, reload: load };
}

/* ─── the page ─────────────────────────────────────────────────────────────── */

export default function RepPortal({ me, onSignOut }) {
  const [section, setSection] = useState("designs");
  const [asking, setAsking] = useState(false);
  const [flash, setFlash] = useState("");
  const [bump, setBump] = useState(0);   // a new request: the Designs page reads again
  const label = SECTIONS.find((s) => s[0] === section)[1];
  const first = (me.rep.name || "").split(" ")[0];

  return (
    <div className="pt-page" data-theme="bone">
      <header className="pt-bar pt-rep-bar">
        <img className="pt-logo" src="/brand/jr-logo-white.png" alt="JR & Co." />
        <button type="button" className="pt-rep-new" onClick={() => setAsking(true)}>
          <span aria-hidden="true">+</span> Request new design
        </button>
        <button type="button" className="pt-link" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      {me.preview ? (
        <p className="pt-preview">
          Preview of {me.rep.name}'s portal. This is exactly what he sees. Nothing you click here is saved or sent.
        </p>
      ) : null}
      <div className="pt-dash">
        <aside className="pt-side">
          <div className="pt-side-top">
            <p className="pt-club-name">{me.rep.name}</p>
            <p className="pt-meta" style={{ margin: 0 }}>JR &amp; Co. sales rep</p>
          </div>
          <nav className="pt-nav pt-rep-nav" aria-label="Sections">
            {SECTIONS.map(([id, name]) => (
              <button key={id} type="button" className={section === id ? "is-on" : ""} aria-current={section === id ? "page" : undefined}
                onClick={() => { setSection(id); setFlash(""); }}>
                {name}
              </button>
            ))}
          </nav>
        </aside>
        <main className="pt-dash-main pt-rep-main">
          <h1 className="pt-title">{section === "designs" ? `Hi ${first}` : label}</h1>
          {flash ? <p className="pt-flash">{flash}</p> : null}
          {section === "designs" ? <Designs key={bump} onAsk={() => setAsking(true)} /> : null}
          {section === "customers" ? <Customers /> : null}
          {section === "orders" ? <Orders /> : null}
          {section === "commissions" ? <Commissions /> : null}
          {section === "archive" ? <Archive /> : null}
        </main>
      </div>
      {asking ? (
        <RequestForm
          me={me}
          onClose={() => setAsking(false)}
          onSent={(r) => {
            setAsking(false);
            setSection("designs");
            setBump((n) => n + 1);
            setFlash(r.merged
              ? `There was already a request in for ${r.request.club}, so this was added to it. Justin has it.`
              : `Sent. Justin has your request for ${r.request.club}, and the designs will show up here once he sends them.`);
          }}
        />
      ) : null}
    </div>
  );
}

/* ─── open designs ─────────────────────────────────────────────────────────── */

function Designs({ onAsk }) {
  const { data, error } = useLoad("rep/designs");
  const [open, setOpen] = useState(null);
  if (!data) return <LoadingCards label="Loading your customers' designs" />;
  const designs = data.designs || [];
  const requests = data.requests || [];
  if (open) return <DesignView number={open} onBack={() => setOpen(null)} />;
  return (
    <>
      <p className="pt-lede pt-rep-lede">Your customers' designs that haven't been ordered yet, newest first. You can look; the club answers in their own portal.</p>
      {requests.length ? (
        <section className="pt-rep-group">
          <h2 className="pt-rep-h2">Your requests</h2>
          <div className="pt-designs">
            {requests.map((r) => (
              <article className="pt-design pt-rep-request" key={r.id}>
                <div className="pt-design-pic pt-rep-pending" aria-hidden="true">
                  <span>{r.status === "started" ? "Being designed" : "Requested"}</span>
                </div>
                <div className="pt-design-body">
                  <div className="pt-design-head">
                    <h3 className="pt-design-no">{r.club}</h3>
                    <span className="pt-badge pt-badge-waiting">{r.status === "started" ? "Justin is on it" : "With Justin"}</span>
                  </div>
                  <p className="pt-meta">
                    Requested {ago(r.createdAt)}
                    {r.buyer && r.buyer.firstName ? ` for ${r.buyer.firstName} ${r.buyer.lastName || ""}` : ""}
                    {r.neededBy ? `. Needed by ${r.neededBy}` : ""}
                  </p>
                  <p className="pt-meta">{(r.products || []).join(", ")}</p>
                  {r.files && r.files.length ? (
                    <p className="pt-meta">{r.files.length} file{r.files.length === 1 ? "" : "s"} sent</p>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}
      <section className="pt-rep-group">
        {requests.length ? <h2 className="pt-rep-h2">Designs</h2> : null}
        {!designs.length ? (
          <div className="pt-empty-state">
            No open designs right now. When Justin sends designs to one of your customers, they show up here.
            <div style={{ marginTop: 16 }}>
              <button type="button" className="pt-btn pt-btn-small" onClick={onAsk}>+ Request new design</button>
            </div>
          </div>
        ) : (
          <div className="pt-designs">
            {designs.map((d) => (
              <article className="pt-design" key={d.number}>
                <button type="button" className="pt-design-pic" onClick={() => setOpen(d.number)} aria-label={`See ${d.company} ${d.number}`}>
                  {d.thumbUrl ? <img src={d.thumbUrl} alt={`${d.company} design`} loading="lazy" /> : <span>{d.count} designs</span>}
                </button>
                <div className="pt-design-body">
                  <div className="pt-design-head">
                    <h3 className="pt-design-no">{d.company}</h3>
                    <span className={`pt-badge pt-badge-${d.status === "account" ? "approved" : d.status}`}>{DESIGN_STATUS[d.status] || d.status}</span>
                  </div>
                  <p className="pt-meta">
                    {d.number}, {d.count} design{d.count === 1 ? "" : "s"}. Saved {ago(d.sent)}
                  </p>
                  <p className="pt-meta">
                    {!d.onPortal
                      ? "Not in the club's portal yet"
                      : d.opens
                        ? `Opened ${d.opens} time${d.opens === 1 ? "" : "s"}, last ${ago(d.lastOpened)}${d.lastBy ? ` by ${d.lastBy}` : ""}`
                        : "The club hasn't opened it yet"}
                  </p>
                  {d.status === "changes" && d.note ? <p className="pt-design-note">{d.note}</p> : null}
                  {d.log && d.log.length ? (
                    <ul className="pt-rep-log">
                      {d.log.map((e, i) => (
                        <li key={i}>
                          <span>{e.text}</span> <span className="pt-meta">{ago(e.at)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="pt-design-actions">
                    <button type="button" className="pt-btn pt-btn-small pt-btn-quiet" onClick={() => setOpen(d.number)}>See the designs</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <ErrorLine error={error} />
    </>
  );
}

function DesignView({ number, onBack }) {
  const { data, error } = useLoad(`rep/design/${encodeURIComponent(number)}`);
  const [pick, setPick] = useState({});   // page letter -> product shown
  const [big, setBig] = useState(null);
  return (
    <div className="pt-rep-view">
      <button type="button" className="pt-link pt-back" onClick={onBack}>Back to designs</button>
      {!data ? <LoadingCards label="Loading the designs" /> : (
        <>
          <h2 className="pt-rep-h2">{data.company} <span className="pt-meta">{data.number}</span></h2>
          <p className="pt-meta">What the club sees, product by product. Only the club can approve or ask for changes.</p>
          <div className="pt-rep-pages">
            {(data.pages || []).map((pg) => {
              const cur = (pg.products || []).find((x) => x.product === pick[pg.letter]) || (pg.products || [])[0];
              return (
                <article className="pt-rep-page" key={pg.letter}>
                  <h3>{pg.name || `Design ${pg.letter}`}</h3>
                  {cur ? (
                    <button type="button" className="pt-rep-page-pic" onClick={() => setBig({ ...cur, name: pg.name })} aria-label="Enlarge">
                      <img src={cur.url} alt={`${pg.name} on the ${cur.product}`} loading="lazy" />
                    </button>
                  ) : null}
                  {(pg.products || []).length > 1 ? (
                    <div className="pt-chips">
                      {pg.products.map((x) => (
                        <button type="button" key={x.product} className={`pt-chip${cur && cur.product === x.product ? " is-on" : ""}`}
                          onClick={() => setPick((p) => ({ ...p, [pg.letter]: x.product }))}>
                          {x.product}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
          {!(data.pages || []).length ? <div className="pt-empty-state">The pictures for this design are still being drawn. Check back in a few minutes.</div> : null}
        </>
      )}
      <ErrorLine error={error} />
      {big ? (
        <div className="pt-modal-back" onClick={() => setBig(null)}>
          <div className="pt-modal pt-modal-pic" role="dialog" aria-modal="true" aria-label={big.name} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pt-modal-x" onClick={() => setBig(null)} aria-label="Close">×</button>
            <img src={big.url} alt={big.name} />
            <div className="pt-modal-pic-foot"><div><h2>{big.name}</h2><p className="pt-meta">{big.product}</p></div></div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ─── customers ────────────────────────────────────────────────────────────── */

const CUSTOMER_SORTS = [
  ["name", "Name"],
  ["lastOrder", "Last order"],
  ["salesThisYear", "Sales this year"],
  ["salesAllTime", "Sales all time"],
  ["openOrders", "Open orders"],
];
const CUSTOMER_FILTERS = [
  ["all", "All"],
  ["open", "Has open orders"],
  ["designs", "Has open designs"],
  ["quiet", "No order in 6 months"],
  ["new", "New, no orders yet"],
];

/* One customer, opened from the Customers page: their open designs and every order (how many, when, where it is). */
function CustomerView({ name, onBack }) {
  const { data, error } = useLoad(`rep/customer?name=${encodeURIComponent(name)}`);
  const [design, setDesign] = useState(null);
  const [big, setBig] = useState(null);
  const [show, setShow] = useState("all");
  if (design) return <DesignView number={design} onBack={() => setDesign(null)} />;
  const c = (data && data.customer) || { name };
  const designs = (data && data.designs) || [];
  const orders = (data && data.orders) || [];
  const list = orders.filter((o) => show === "all" || (show === "open" ? o.open : !o.open));
  const pieces = orders.reduce((n, o) => n + (Number(o.quantity) || 0), 0);
  return (
    <div className="pt-rep-view">
      <button type="button" className="pt-link pt-back" onClick={onBack}>Back to customers</button>
      <h2 className="pt-rep-h2">{c.name}</h2>
      <p className="pt-meta">{[c.city, c.state].filter(Boolean).join(", ")}</p>
      {c.contact || c.email || c.phone ? (
        <p className="pt-rep-contact">
          {c.contact ? <b>{c.contact}</b> : null}
          {c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : null}
          {c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : null}
        </p>
      ) : null}
      {!data ? <LoadingCards label={`Loading ${name}`} /> : (
        <>
          <dl className="pt-rep-stats">
            <div><dt>Orders</dt><dd>{c.orders || 0}</dd></div>
            <div><dt>Pieces</dt><dd>{pieces}</dd></div>
            <div><dt>Open orders</dt><dd>{c.openOrders || 0}</dd></div>
            <div><dt>Sales this year</dt><dd>{money(c.salesThisYear)}</dd></div>
            <div><dt>All time</dt><dd>{money(c.salesAllTime)}</dd></div>
            <div><dt>First order</dt><dd>{c.firstOrder ? when(c.firstOrder) : "None yet"}</dd></div>
          </dl>

          <section className="pt-rep-group">
            <h2 className="pt-rep-h2">Open designs</h2>
            {!designs.length ? <p className="pt-meta">No open designs right now.</p> : (
              <div className="pt-designs">
                {designs.map((d) => (
                  <article className="pt-design" key={d.number}>
                    <button type="button" className="pt-design-pic" onClick={() => setDesign(d.number)} aria-label={`See ${d.number}`}>
                      {d.thumbUrl ? <img src={d.thumbUrl} alt={`${d.company} design`} loading="lazy" /> : <span>{d.count} designs</span>}
                    </button>
                    <div className="pt-design-body">
                      <div className="pt-design-head">
                        <h3 className="pt-design-no">{d.number}</h3>
                        <span className={`pt-badge pt-badge-${d.status === "account" ? "approved" : d.status}`}>{DESIGN_STATUS[d.status] || d.status}</span>
                      </div>
                      <p className="pt-meta">{d.count} design{d.count === 1 ? "" : "s"}. Saved {ago(d.sent)}</p>
                      <p className="pt-meta">
                        {!d.onPortal ? "Not in the club's portal yet" : d.opens
                          ? `Opened ${d.opens} time${d.opens === 1 ? "" : "s"}, last ${ago(d.lastOpened)}${d.lastBy ? ` by ${d.lastBy}` : ""}`
                          : "The club hasn't opened it yet"}
                      </p>
                      {d.status === "changes" && d.note ? <p className="pt-design-note">{d.note}</p> : null}
                      <div className="pt-design-actions">
                        <button type="button" className="pt-btn pt-btn-small pt-btn-quiet" onClick={() => setDesign(d.number)}>See the designs</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="pt-rep-group">
            <h2 className="pt-rep-h2">Orders</h2>
            {orders.length ? (
              <div className="pt-chips pt-rep-filters" role="radiogroup" aria-label="Show">
                {[["all", `All (${orders.length})`], ["open", `Being made (${orders.filter((o) => o.open).length})`], ["done", `Shipped (${orders.filter((o) => !o.open).length})`]].map(([v, l]) => (
                  <button type="button" key={v} role="radio" aria-checked={show === v} className={`pt-chip${show === v ? " is-on" : ""}`} onClick={() => setShow(v)}>{l}</button>
                ))}
              </div>
            ) : null}
            {!orders.length ? <p className="pt-meta">No orders yet.</p> : (
              <div className="pt-orders">
                {list.map((o) => (
                  <article className={`pt-order${o.imageUrl ? "" : " pt-order-nopic"}`} key={o.number}>
                    {o.imageUrl ? (
                      <button type="button" className="pt-order-pic" onClick={() => setBig(o)} aria-label={`Enlarge ${o.design || o.product}`}>
                        <img src={o.imageUrl} alt={o.design || o.product} loading="lazy" />
                      </button>
                    ) : null}
                    <div className="pt-order-body">
                      <h3 className="pt-order-name">{o.design || o.product}</h3>
                      <p className="pt-meta">
                        {[o.design ? o.product : "", `${o.quantity} pcs`, o.total ? money(o.total) : "", `Order ${o.number}`].filter(Boolean).join(", ")}
                      </p>
                      <p className="pt-meta">
                        {o.date ? `Ordered ${when(o.date)}` : ""}
                        {o.open && o.due ? `${o.date ? ". " : ""}Due ${when(o.due)}` : ""}
                        {!o.open ? `${o.date ? ". " : ""}Shipped${o.shipped && o.shipped !== o.quantity ? ` ${o.shipped} pcs` : ""}` : ""}
                      </p>
                      {o.open ? <Progress step={o.step} steps={o.steps} /> : null}
                    </div>
                  </article>
                ))}
                {!list.length ? <div className="pt-empty-state">Nothing here.</div> : null}
              </div>
            )}
          </section>
        </>
      )}
      <ErrorLine error={error} />
      {big ? (
        <div className="pt-modal-back" onClick={() => setBig(null)}>
          <div className="pt-modal pt-modal-pic" role="dialog" aria-modal="true" aria-label={big.design} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pt-modal-x" onClick={() => setBig(null)} aria-label="Close">×</button>
            <img src={big.imageUrl} alt={big.design} />
            <div className="pt-modal-pic-foot"><div><h2>{big.design || big.product}</h2><p className="pt-meta">{c.name}, {big.product}</p></div></div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Customers() {
  const { data, error } = useLoad("rep/customers");
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("name");
  const [filter, setFilter] = useState("all");
  const list = useMemo(() => {
    const all = (data && data.customers) || [];
    const t = q.trim().toLowerCase();
    const half = new Date(Date.now() - 182 * 86400000).toISOString().slice(0, 10);
    const keep = all.filter((c) => {
      if (t && ![c.name, c.city, c.state, c.contact, c.email].some((v) => String(v || "").toLowerCase().includes(t))) return false;
      if (filter === "open") return c.openOrders > 0;
      if (filter === "designs") return c.openDesigns > 0;
      if (filter === "quiet") return c.orders > 0 && (!c.lastOrder || c.lastOrder < half);
      if (filter === "new") return !c.orders;
      return true;
    });
    const by = {
      name: (a, b) => a.name.localeCompare(b.name),
      lastOrder: (a, b) => String(b.lastOrder || "").localeCompare(String(a.lastOrder || "")),
      salesThisYear: (a, b) => b.salesThisYear - a.salesThisYear,
      salesAllTime: (a, b) => b.salesAllTime - a.salesAllTime,
      openOrders: (a, b) => b.openOrders - a.openOrders,
    }[sort];
    return [...keep].sort(by);
  }, [data, q, sort, filter]);
  if (open) return <CustomerView name={open} onBack={() => setOpen(null)} />;
  if (!data) return <LoadingCards label="Loading your customers" />;
  const all = data.customers || [];
  return (
    <>
      <div className="pt-rep-tools">
        <input className="pt-input" type="search" placeholder="Search by club, town or contact" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        <label className="pt-rep-sort">
          <span className="pt-meta">Sort</span>
          <select className="pt-input" value={sort} onChange={(e) => setSort(e.target.value)}>
            {CUSTOMER_SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>
      <div className="pt-chips pt-rep-filters" role="radiogroup" aria-label="Show">
        {CUSTOMER_FILTERS.map(([v, l]) => (
          <button type="button" key={v} role="radio" aria-checked={filter === v} className={`pt-chip${filter === v ? " is-on" : ""}`} onClick={() => setFilter(v)}>{l}</button>
        ))}
      </div>
      <p className="pt-meta">{list.length === all.length ? `${all.length} customer${all.length === 1 ? "" : "s"}` : `${list.length} of ${all.length} customers`}</p>
      {!all.length ? (
        <div className="pt-empty-state">No customers on your name yet. Once Justin puts you on a club, it shows up here by itself.</div>
      ) : (
        <div className="pt-rep-cards">
          {list.map((c) => (
            <article className="pt-rep-card" key={c.name} onClick={(e) => { if (!e.target.closest("a")) setOpen(c.name); }}
              style={{ cursor: "pointer" }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setOpen(c.name); }}
              aria-label={`Open ${c.name}`}>
              <div className="pt-rep-card-head">
                <h3>{c.name}</h3>
                {c.isNew ? <span className="pt-badge">New</span> : null}
              </div>
              <p className="pt-meta">{[c.city, c.state].filter(Boolean).join(", ")}</p>
              {c.contact || c.email || c.phone ? (
                <p className="pt-rep-contact">
                  {c.contact ? <b>{c.contact}</b> : null}
                  {c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : null}
                  {c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : null}
                </p>
              ) : null}
              <dl className="pt-rep-stats">
                <div><dt>Last order</dt><dd>{c.lastOrder ? when(c.lastOrder) : "None yet"}</dd></div>
                <div><dt>Open orders</dt><dd>{c.openOrders}</dd></div>
                <div><dt>Open designs</dt><dd>{c.openDesigns}</dd></div>
                <div><dt>Sales this year</dt><dd>{money(c.salesThisYear)}</dd></div>
                <div><dt>All time</dt><dd>{money(c.salesAllTime)}</dd></div>
                <div><dt>Orders</dt><dd>{c.orders}</dd></div>
              </dl>
              <p className="pt-meta" style={{ marginTop: 8, fontWeight: 600 }}>See designs and orders ›</p>
            </article>
          ))}
          {!list.length ? <div className="pt-empty-state">Nothing matches. Clear the search or pick All.</div> : null}
        </div>
      )}
      <ErrorLine error={error} />
    </>
  );
}

/* ─── open orders ──────────────────────────────────────────────────────────── */

function Progress({ step, steps }) {
  return (
    <ol className="pt-rep-steps" aria-label={`At ${steps[step]}`}>
      {steps.map((s, i) => (
        <li key={s} className={i < step ? "done" : i === step ? "here" : ""}>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  );
}

function Orders() {
  const { data, error } = useLoad("rep/orders");
  const [q, setQ] = useState("");
  const [club, setClub] = useState("");
  const [big, setBig] = useState(null);
  if (!data) return <LoadingCards label="Loading open orders" />;
  const all = data.open || [];
  const clubs = [...new Set(all.map((o) => o.company))].sort();
  const t = q.trim().toLowerCase();
  const list = all.filter((o) => (!club || o.company === club)
    && (!t || [o.company, o.design, o.product, o.number].some((v) => String(v || "").toLowerCase().includes(t))));
  return (
    <>
      <div className="pt-rep-tools">
        <input className="pt-input" type="search" placeholder="Search by club, design or order number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search orders" />
        {clubs.length > 1 ? (
          <select className="pt-input pt-rep-pick" value={club} onChange={(e) => setClub(e.target.value)} aria-label="Customer">
            <option value="">Every customer</option>
            {clubs.map((c) => <option key={c}>{c}</option>)}
          </select>
        ) : null}
      </div>
      {!all.length ? (
        <div className="pt-empty-state">None of your customers have an order being made right now.</div>
      ) : (
        <div className="pt-orders">
          {list.map((o) => (
            <article className={`pt-order${o.imageUrl ? "" : " pt-order-nopic"}`} key={o.number}>
              {o.imageUrl ? (
                <button type="button" className="pt-order-pic" onClick={() => setBig(o)} aria-label={`Enlarge ${o.design || o.product}`}>
                  <img src={o.imageUrl} alt={o.design || o.product} loading="lazy" />
                </button>
              ) : null}
              <div className="pt-order-body">
                <p className="pt-rep-club">{o.company}</p>
                <h3 className="pt-order-name">{o.design || o.product}</h3>
                <p className="pt-meta">
                  {[o.design ? o.product : "", o.quantity ? `${o.quantity} pcs` : "", `Order ${o.number}`].filter(Boolean).join(", ")}
                </p>
                <p className="pt-meta">
                  {o.date ? `Ordered ${when(o.date)}` : ""}
                  {o.due ? `${o.date ? ". " : ""}Due ${when(o.due)}` : ""}
                </p>
                <Progress step={o.step} steps={o.steps} />
              </div>
            </article>
          ))}
          {!list.length ? <div className="pt-empty-state">Nothing matches.</div> : null}
        </div>
      )}
      <ErrorLine error={error} />
      {big ? (
        <div className="pt-modal-back" onClick={() => setBig(null)}>
          <div className="pt-modal pt-modal-pic" role="dialog" aria-modal="true" aria-label={big.design} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pt-modal-x" onClick={() => setBig(null)} aria-label="Close">×</button>
            <img src={big.imageUrl} alt={big.design} />
            <div className="pt-modal-pic-foot"><div><h2>{big.design || big.product}</h2><p className="pt-meta">{big.company}, {big.product}</p></div></div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/* ─── commissions ──────────────────────────────────────────────────────────── */

let commissionsCache = null;   // both commission pages read the same thing
function useCommissions() {
  const [data, setData] = useState(commissionsCache && Date.now() - commissionsCache.at < 60000 ? commissionsCache.data : null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (data) return;
    api("rep/commissions")
      .then((r) => { commissionsCache = { at: Date.now(), data: r }; setData(r); })
      .catch((e) => { setError(e.message); setData({ current: [], archive: [], totals: {} }); });
  }, [data]);
  return { data, error };
}

function CommissionRow({ r, paid }) {
  return (
    <tr>
      <td data-label="Customer"><b>{r.company}</b><span className="pt-meta pt-rep-sub">{r.designs}</span></td>
      <td data-label="Invoice">{r.invoiceNum ? `#${r.invoiceNum}` : "Not invoiced yet"}</td>
      <td data-label="Pieces">{r.pieces}</td>
      <td data-label={r.estimate ? "Sales (estimate)" : "Sales"}>{money(r.sales)}</td>
      <td data-label={`Commission (${r.pct}%)`}><b>{money(r.commission)}</b></td>
      <td data-label={paid ? "Paid" : r.state === "owed" ? "Pay due" : "Ordered"}>
        {paid ? when(r.paidDate) : r.state === "owed" ? (r.payDue ? when(r.payDue) : "Soon") : when(r.orderDate)}
      </td>
    </tr>
  );
}

function CommissionTable({ rows, paid, when: dateLabel }) {
  return (
    <div className="pt-rep-table-wrap">
      <table className="pt-rep-table">
        <thead>
          <tr>
            <th>Customer</th><th>Invoice</th><th>Pieces</th><th>Sales</th><th>Commission</th><th>{paid ? "Paid" : dateLabel || "Ordered"}</th>
          </tr>
        </thead>
        <tbody>{rows.map((r) => <CommissionRow key={r.key} r={r} paid={paid} />)}</tbody>
      </table>
    </div>
  );
}

function Commissions() {
  const { data, error } = useCommissions();
  if (!data) return <LoadingCards label="Loading your commissions" />;
  const cur = data.current || [];
  const t = data.totals || {};
  const owed = cur.filter((r) => r.state === "owed");
  const invoiced = cur.filter((r) => r.state === "invoiced");
  const making = cur.filter((r) => r.state === "open");
  return (
    <>
      <div className="pt-rep-tiles">
        <div className="pt-rep-tile"><span>Owed to you</span><b>{money(t.owed)}</b><small>The customer has paid</small></div>
        <div className="pt-rep-tile"><span>Coming</span><b>{money(t.coming)}</b><small>Once the customer pays</small></div>
        <div className="pt-rep-tile"><span>Paid this year</span><b>{money(t.paidThisYear)}</b><small>In the archive</small></div>
      </div>
      {!cur.length ? <div className="pt-empty-state">Nothing owed or coming right now. Everything paid is in the Commission archive.</div> : null}
      {owed.length ? (
        <section className="pt-rep-group">
          <h2 className="pt-rep-h2">Owed to you</h2>
          <p className="pt-meta">The customer paid these invoices. Commission is paid at the end of the month they paid.</p>
          <CommissionTable rows={owed} when="Pay due" />
        </section>
      ) : null}
      {invoiced.length ? (
        <section className="pt-rep-group">
          <h2 className="pt-rep-h2">Waiting on the customer to pay</h2>
          <p className="pt-meta">Invoiced. It moves to Owed to you as soon as the customer pays.</p>
          <CommissionTable rows={invoiced} when="Ordered" />
        </section>
      ) : null}
      {making.length ? (
        <section className="pt-rep-group">
          <h2 className="pt-rep-h2">Being made</h2>
          <p className="pt-meta">Not invoiced yet, so these are estimates from the order prices. The invoice sets the final number.</p>
          <CommissionTable rows={making} />
        </section>
      ) : null}
      <ErrorLine error={error} />
    </>
  );
}

function Archive() {
  const { data, error } = useCommissions();
  const [year, setYear] = useState("all");
  const [q, setQ] = useState("");
  if (!data) return <LoadingCards label="Loading your paid commissions" />;
  const all = data.archive || [];
  const years = [...new Set(all.map((r) => (r.paidDate || "").slice(0, 4)).filter(Boolean))].sort().reverse();
  const t = q.trim().toLowerCase();
  const list = all.filter((r) => (year === "all" || (r.paidDate || "").startsWith(year))
    && (!t || [r.company, r.invoiceNum, r.designs].some((v) => String(v || "").toLowerCase().includes(t))));
  const total = list.reduce((s, r) => s + (Number(r.commission) || 0), 0);
  return (
    <>
      <div className="pt-rep-tools">
        <input className="pt-input" type="search" placeholder="Search by club or invoice" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search paid commissions" />
        <select className="pt-input pt-rep-pick" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year">
          <option value="all">Every year</option>
          {years.map((y) => <option key={y}>{y}</option>)}
        </select>
      </div>
      {!all.length ? (
        <div className="pt-empty-state">No commission paid yet. Once JR &amp; Co. pays you for an invoice, it moves here.</div>
      ) : (
        <>
          <p className="pt-rep-total">{money(total)} paid{year === "all" ? "" : ` in ${year}`}, {list.length} invoice{list.length === 1 ? "" : "s"}</p>
          <CommissionTable rows={list} paid />
        </>
      )}
      <ErrorLine error={error} />
    </>
  );
}

/* ─── + Request new design ─────────────────────────────────────────────────── */

const ACCEPT = "image/*,application/pdf,.ai,.eps,.svg,.psd,.pdf,.png,.jpg,.jpeg,.tif,.tiff,.heic,.webp,.gif";

/** Logo or picture? Vector files are logos. A picture with see-through parts, or only a few colors, is a logo; a photo
    has thousands of colors. The rep can flip it either way. */
async function guessKind(file, serverGuess) {
  const n = (file.name || "").toLowerCase();
  if (/\.(ai|eps|svg|pdf|psd)$/.test(n) || /logo|crest/.test(n)) return "logo";
  if (/^(img_|dsc|pxl_)|photo|screenshot|\.heic$/.test(n)) return "picture";
  if (!/^image\//.test(file.type || "")) return serverGuess || "logo";
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const c = document.createElement("canvas");
    c.width = 64; c.height = 64;
    const x = c.getContext("2d");
    x.drawImage(img, 0, 0, 64, 64);
    URL.revokeObjectURL(url);
    const d = x.getImageData(0, 0, 64, 64).data;
    const colors = new Set();
    let clear = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) { clear++; continue; }
      colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
    }
    if (clear > 64 * 64 * 0.04) return "logo";
    return colors.size < 180 ? "logo" : "picture";
  } catch (_) {
    return serverGuess || "logo";
  }
}

function RequestForm({ me, onClose, onSent }) {
  const products = (me.options && me.options.products) || [];
  const states = (me.options && me.options.states) || [];
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", club: "", city: "", state: "", products: [], quantity: "",
    neededBy: "", colors: "", notes: "" });
  const [files, setFiles] = useState([]);   // [{key, file, name, preview, progress, id, kind, error}]
  const { busy, error, setError, run } = useSubmit();
  const input = useRef(null);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e && e.target ? e.target.value : e }));

  useEffect(() => () => files.forEach((x) => x.preview && URL.revokeObjectURL(x.preview)), []);
  useEffect(() => {
    const k = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy, onClose]);

  const update = (key, patch) => setFiles((list) => list.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  async function addFiles(list) {
    for (const file of Array.from(list || [])) {
      const key = `${Date.now()}-${Math.random()}`;
      const preview = /^image\/(png|jpe?g|gif|webp|svg\+xml)$/.test(file.type || "") ? URL.createObjectURL(file) : "";
      setFiles((p) => [...p, { key, file, name: file.name, preview, progress: 0, id: "", kind: "", error: "" }]);
      guessKind(file).then((kind) => setFiles((p) => p.map((x) => (x.key === key && !x.kindSet ? { ...x, kind } : x))));
      apiUpload("rep/upload", file, (v) => update(key, { progress: v }))
        .then((r) => setFiles((p) => p.map((x) => (x.key === key ? { ...x, id: r.id, progress: 1, kind: x.kind || r.kind } : x))))
        .catch((e) => update(key, { error: e.message }));
    }
  }
  const remove = (key) => setFiles((p) => p.filter((x) => x.key !== key));
  const uploading = files.some((x) => !x.id && !x.error);
  const ready = f.firstName.trim() && f.lastName.trim() && f.email.trim() && f.club.trim() && f.city.trim() && f.state && f.products.length;

  async function send() {
    setError("");
    if (!ready) return setError("Fill in the buyer, the club, its town and state, and pick at least one product.");
    if (uploading) return setError("Wait for the files to finish going up.");
    const r = await run(() => api("rep/request", { method: "POST", body: { ...f,
      files: files.filter((x) => x.id).map((x) => ({ id: x.id, name: x.name, kind: x.kind || "logo" })) } }));
    if (r) onSent(r);
  }

  return (
    <div className="pt-modal-back pt-rep-sheet-back" onClick={() => !busy && onClose()}>
      <div className="pt-rep-sheet" role="dialog" aria-modal="true" aria-label="Request new design" onClick={(e) => e.stopPropagation()}>
        <div className="pt-rep-sheet-head">
          <h2>Request new design</h2>
          <button type="button" className="pt-modal-x pt-rep-x" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
        </div>
        <p className="pt-meta">Justin gets it right away with the logos ready to design. Nothing goes to the club until he sends the designs, and you'll be copied on that email.</p>

        <div className="pt-block">
          <h3 className="pt-block-title">The buyer</h3>
          <div className="pt-two">
            <Field label="First name"><input className="pt-input" value={f.firstName} onChange={set("firstName")} autoComplete="off" /></Field>
            <Field label="Last name"><input className="pt-input" value={f.lastName} onChange={set("lastName")} autoComplete="off" /></Field>
          </div>
          <Field label="Email"><input className="pt-input" type="email" inputMode="email" value={f.email} onChange={set("email")} autoComplete="off" /></Field>
        </div>

        <div className="pt-block">
          <h3 className="pt-block-title">The club</h3>
          <Field label="Club name"><input className="pt-input" value={f.club} onChange={set("club")} autoComplete="off" /></Field>
          <div className="pt-two">
            <Field label="Town"><input className="pt-input" value={f.city} onChange={set("city")} autoComplete="off" /></Field>
            <Field label="State"><StateSelect value={f.state} onChange={set("state")} states={states} /></Field>
          </div>
        </div>

        <div className="pt-block">
          <h3 className="pt-block-title">What they're looking for</h3>
          <Choices label="Products" options={products} value={f.products} onChange={set("products")} multi all />
          <div className="pt-two">
            <Field label="Rough quantity" hint="About 24, about 100, and so on">
              <input className="pt-input" value={f.quantity} onChange={set("quantity")} />
            </Field>
            <Field label="Needed by" hint="Spring, July, member-guest, whatever they said">
              <input className="pt-input" value={f.neededBy} onChange={set("neededBy")} />
            </Field>
          </div>
          <Field label="Colors to use or avoid" hint="Optional">
            <input className="pt-input" value={f.colors} onChange={set("colors")} placeholder="Navy and gold, no red" />
          </Field>
          <Field label="Notes" hint="Anything specific: the look they want, a cover they liked, the occasion">
            <textarea className="pt-input pt-textarea" rows={4} value={f.notes} onChange={set("notes")} />
          </Field>
        </div>

        <div className="pt-block">
          <h3 className="pt-block-title">Logos and pictures</h3>
          <div className="pt-drop" role="button" tabIndex={0}
            onClick={() => input.current && input.current.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current && input.current.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
            <input ref={input} type="file" accept={ACCEPT} multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            Drop files here, or tap to choose. Any kind: JPG, PNG, PDF, Illustrator, EPS, SVG, PSD, phone photos.
          </div>
          {files.length ? (
            <ul className="pt-rep-files">
              {files.map((x) => (
                <li key={x.key} className={x.error ? "bad" : ""}>
                  <div className="pt-rep-file-pic">{x.preview ? <img src={x.preview} alt="" /> : <span>{(x.name.split(".").pop() || "").toUpperCase()}</span>}</div>
                  <div className="pt-rep-file-body">
                    <b>{x.name}</b>
                    {x.error ? <span className="pt-error">{x.error}</span> : !x.id ? (
                      <span className="pt-rep-bar-line"><i style={{ width: `${Math.round((x.progress || 0) * 100)}%` }} /></span>
                    ) : (
                      <div className="pt-seg pt-rep-kind" role="radiogroup" aria-label={`${x.name} is a`}>
                        {[["logo", "Logo"], ["picture", "Picture"]].map(([v, l]) => (
                          <button type="button" key={v} role="radio" aria-checked={x.kind === v} className={x.kind === v ? "on" : ""}
                            onClick={() => update(x.key, { kind: v, kindSet: true })}>{l}</button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button type="button" className="pt-link pt-danger" onClick={() => remove(x.key)}>Remove</button>
                </li>
              ))}
            </ul>
          ) : null}
          {files.length ? <p className="pt-meta">Logos go on the designs, spread across them. Pictures (a course photo, a cover they liked) are for Justin to look at.</p> : null}
        </div>

        <ErrorLine error={error} />
        <div className="pt-row pt-rep-send">
          <button type="button" className="pt-btn pt-btn-quiet" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="pt-btn" onClick={send} disabled={busy || uploading}>
            {busy ? "Sending…" : uploading ? "Files going up…" : "Send to Justin"}
          </button>
        </div>
      </div>
    </div>
  );
}
