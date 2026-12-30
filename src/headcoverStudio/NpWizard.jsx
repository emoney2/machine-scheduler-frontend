import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import NumberThreads from "./NumberThreads";
import NeedlepointLogoEditor from "./NeedlepointLogoEditor";
import NpColorPick from "./NpColorPick";
import { npTurnRight, npTrim, nearestThread, npBackgrounds, NP_ALT_BACKGROUNDS, NP_FOB, NP_WRAP, NP_GAP } from "./npAuto";

/* Create needlepoint logos: one walk from the club's logos to a batch of belts and key fobs.
     1 Logos   add up to 3
     2 each logo in turn: the AI draws it (18 tall for a belt, or standing up for a key fob: its shape decides),
       pick a draft, then see it on a belt and a key fob side by side; turn it, touch it up or leave it off either
     3 Finish  thread colors, then every design is made
   Everything picked lives in `work`, kept by the Studio (and in this browser), so going back, closing the wizard or
   a page reload never loses a step. */

export const NP_BELT_ROWS = 24, NP_BELT_TALL = 18;
export const newNpWork = () => ({ step: "logos", i: 0, items: {} });

/** The quarter turns a logo can take on a product (0 = as it sits there first), only the ones that fit. */
function baseFor(item, product) {
  const c = item.charts || {};
  if (product === "belt") return c.belt ? { o: c.belt, own: true } : c.fob ? { o: npTurnRight(c.fob), own: false } : null;
  return c.fob ? { o: c.fob, own: true } : c.belt ? { o: npTurnRight(c.belt), own: false } : null;
}
const turned = (o, n) => { let r = npTrim(o); for (let k = 0; k < n; k++) r = npTurnRight(r); return r; };
const fits = (o, product) => (product === "belt" ? o.rows <= NP_BELT_ROWS : o.cols <= NP_WRAP.cols && o.rows <= NP_WRAP.rows);
export function npTurns(item, product) {
  const b = baseFor(item, product); if (!b) return [];
  // a belt logo that already stands up is never offered upside down
  return [0, 1, 2, 3].filter((n) => !(product === "belt" && b.own && n === 2) && fits(turned(b.o, n), product));
}
/** The logo as it goes on a belt or key fob, or null when it's left off (or can't fit). */
export function npPlaced(item, product, evenOff = false) {
  if (!item || (!evenOff && !(item.on || {})[product])) return null;
  const b = baseFor(item, product), ok = npTurns(item, product); if (!b || !ok.length) return null;
  const n = (item.turn || {})[product] || 0;
  return turned(b.o, ok.includes(n) ? n : ok[0]);
}
/** Every logo's place: { belt: [logo], "key-fob": [logo] } */
export function npLists(logos, work) {
  const of = (p) => logos.map((g) => npPlaced(work.items[g.id], p)).filter(Boolean);
  return { belt: of("belt"), "key-fob": of("key-fob") };
}

const readCanvas = (file) => new Promise((res) => {
  const u = URL.createObjectURL(file), im = new Image();
  im.onload = () => { const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext("2d").drawImage(im, 0, 0); URL.revokeObjectURL(u); res(c); };
  im.onerror = () => { URL.revokeObjectURL(u); res(null); };
  im.src = u;
});
/* width over height of the logo itself, its empty border left out */
function aspectOf(c) {
  const k = Math.min(1, 300 / Math.max(c.width, c.height)), w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
  const s = document.createElement("canvas"); s.width = w; s.height = h; const x = s.getContext("2d"); x.drawImage(c, 0, 0, w, h);
  const p = x.getImageData(0, 0, w, h).data;
  const box = (ink) => {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) for (let q = 0; q < w; q++) if (ink((y * w + q) * 4)) { x0 = Math.min(x0, q); x1 = Math.max(x1, q); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return x1 < 0 ? null : (x1 - x0 + 1) / (y1 - y0 + 1);
  };
  return box((i) => p[i + 3] > 40 && !(p[i] > 235 && p[i + 1] > 235 && p[i + 2] > 235)) || box((i) => p[i + 3] > 40) || w / h;
}
export const npKindOf = (aspect) => (aspect < 0.8 ? "fob" : "belt");   // clearly taller than wide: a key fob logo
const freshItem = (kind) => ({ kind, charts: {}, drafts: {}, turn: {}, past: [],
  on: kind === "fob" ? { belt: false, "key-fob": true } : { belt: true, "key-fob": true } });

const lum = (h) => { const n = parseInt(String(h).replace("#", "").slice(0, 6), 16); return 0.3 * ((n >> 16) & 255) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255); };
/* a canvas color the logo shows up on: the main thread picked, unless the logo would vanish into it */
function groundFor(o, main) {
  const n = {}; o.cells.forEach((r) => r.forEach((v) => { if (v >= 0) n[v] = (n[v] || 0) + 1; }));
  const top = Object.keys(n).sort((a, b) => n[b] - n[a])[0], L = top === undefined ? 128 : lum(o.palette[top].hex);
  if (main && Math.abs(lum(main) - L) > 60) return main;
  return L > 125 ? "#1B2853" : "#F4E3C9";
}

function Grid({ w, h, px, bg, logos, fold }) {   // logos: [{ o, x, y }] in stitches
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    c.width = w * px; c.height = h * px;
    const g = c.getContext("2d"); g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    logos.forEach(({ o, x, y }) => o.cells.forEach((r, ry) => r.forEach((v, rx) => {
      if (v >= 0 && o.palette[v]) { g.fillStyle = o.palette[v].hex; g.fillRect((x + rx) * px, (y + ry) * px, px - 0.6, px - 0.6); }
    })));
    if (fold) { g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = 2; g.setLineDash([8, 6]); g.beginPath(); g.moveTo(0, c.height / 2); g.lineTo(c.width, c.height / 2); g.stroke(); }
  });
  return <canvas ref={ref} />;
}
function BeltPic({ o, bg }) {
  const w = Math.max(100, o.cols * 2 + NP_GAP + 16), list = [];
  for (let x = 8; x < w; x += o.cols + NP_GAP) list.push({ o, x, y: Math.floor((NP_BELT_ROWS - o.rows) / 2) });
  return <Grid w={w} h={NP_BELT_ROWS} px={7} bg={bg} logos={list} />;
}
function FobPic({ o, bg }) {
  const wrap = o.rows > NP_FOB.rows, h = NP_FOB.rows * (wrap ? 2 : 1);
  return <Grid w={NP_FOB.cols} h={h} px={7} bg={bg} fold={wrap} logos={[{ o, x: Math.floor((NP_FOB.cols - o.cols) / 2), y: Math.floor((h - o.rows) / 2) }]} />;
}
function DraftPic({ o }) {
  return <Grid w={o.cols + 4} h={o.rows + 4} px={8} bg={groundFor(o)} logos={[{ o, x: 2, y: 2 }]} />;
}

export default function NpWizard({ apiRoot, club, logos, picker, work, setWork, colors, setColors, chart, setChart, emptyColors,
  made, later, need, busyText, resumed, onFresh, onFinish, onClose }) {
  const [err, setErr] = useState({});        // logo id + kind -> what went wrong
  const [busy, setBusy] = useState({});      // logo id + kind -> the AI is drawing it
  const flying = useRef(new Set());
  const [edit, setEdit] = useState(null);    // the logo open in the stitch editor: "belt" | "fob"
  const [number, setNumber] = useState(null);   // a draft whose threads are being numbered
  const [keepOld, setKeepOld] = useState(false);
  const top = useRef(null);
  const step = work.step, i = Math.min(work.i, Math.max(0, logos.length - 1)), logo = logos[i], item = logo && work.items[logo.id];
  const go = (st, k = 0) => { setNumber(null); setEdit(null); setWork((w) => ({ ...w, step: st, i: k })); };
  useEffect(() => { if (top.current) top.current.scrollTop = 0; }, [step, i]);
  const patch = (id, f) => setWork((w) => (w.items[id] ? { ...w, items: { ...w.items, [id]: f(w.items[id]) } } : w));
  // a change that Undo takes back
  const change = (id, f) => patch(id, (it) => ({ ...f(it), past: [...(it.past || []).slice(-19), { charts: it.charts, turn: it.turn, on: it.on, kind: it.kind }] }));
  const undo = (id) => patch(id, (it) => { const p = it.past || []; return p.length ? { ...it, ...p[p.length - 1], past: p.slice(0, -1) } : it; });

  // each logo's shape decides how it starts: read once, when it's added
  const reading = useRef(new Set());
  useEffect(() => {
    logos.forEach(async (g) => {
      if (work.items[g.id] || reading.current.has(g.id)) return;
      reading.current.add(g.id);
      let it;
      if (g.lib) {   // a saved needlepoint logo is already stitches: no AI step
        const o = npTrim(g.lib), kind = o.rows > NP_BELT_ROWS ? "fob" : npKindOf(o.cols / o.rows);
        it = { ...freshItem(kind), charts: { [kind]: o } };
      } else { const c = await readCanvas(g.file); it = freshItem(npKindOf(c ? aspectOf(c) : 1)); }
      reading.current.delete(g.id);
      setWork((w) => (w.items[g.id] ? w : { ...w, items: { ...w.items, [g.id]: it } }));
    });
  }, [logos, work.items]);
  useEffect(() => { if (!logos.length && step !== "logos") go("logos"); }, [logos.length, step]);

  const fetchDrafts = async (g, kind, tall) => {
    const fd = new FormData(); fd.append("file", g.file, "logo.png"); fd.append("product", kind === "fob" ? "key-fob" : "belt");
    const rows = tall || (kind === "belt" ? NP_BELT_TALL : 0); if (rows) fd.append("rows", String(rows));
    const r = await axios.post(`${apiRoot}/needlepoint/ai-logo`, fd, { withCredentials: true, timeout: 240000 });
    const got = (r.data.options || []).map((o) => ({ ...npTrim(o), label: o.label }));
    if (!got.length) throw new Error("No drafts came back. Try again.");
    return got;
  };
  const draw = async (g, kind, tall) => {
    const k = g.id + kind; if (!g.file || flying.current.has(k)) return;
    flying.current.add(k); setBusy((b) => ({ ...b, [k]: true })); setErr((e) => ({ ...e, [k]: "" }));
    try {
      const got = await fetchDrafts(g, kind, tall);
      patch(g.id, (it) => ({ ...it, drafts: { ...it.drafts, [kind]: [...got, ...((it.drafts || {})[kind] || [])].slice(0, 9) } }));   // earlier drafts stay, after the new ones
    } catch (e) {
      setErr((x) => ({ ...x, [k]: (e.response && e.response.data && e.response.data.error) || (e.response ? "The drafts didn't come back. Try again." : e.message) }));
    } finally { flying.current.delete(k); setBusy((b) => ({ ...b, [k]: false })); }
  };
  // the AI starts by itself on the logo being looked at, then on the next one so it's ready
  const needs = (g) => { const it = g && work.items[g.id]; return !!(it && g.file && !it.charts[it.kind] && !((it.drafts || {})[it.kind] || []).length && !err[g.id + it.kind]); };
  useEffect(() => {
    if (step !== "logo") return;
    if (needs(logo)) { draw(logo, item.kind, (item.tall || {})[item.kind]); return; }
    if (logo && !busy[logo.id + (item ? item.kind : "")]) { const nx = logos[i + 1]; if (needs(nx)) draw(nx, work.items[nx.id].kind); }
  });

  const use = (o) => {   // a draft (numbered) becomes this logo's chart
    const kind = item.kind, product = kind === "fob" ? "key-fob" : "belt";
    setNumber(null);
    change(logo.id, (it) => ({ ...it, redo: false, charts: { ...it.charts, [kind]: npTrim(o) }, turn: { ...it.turn, [product]: 0 }, on: { ...it.on, [product]: true } }));
  };
  const pick = (o) => {   // colors already matched to your threads need no numbering
    const known = new Set(((chart && chart.threads) || []).map((t) => String(t.code).toUpperCase()));
    if (o.palette.every((p) => p.code && known.has(String(p.code).toUpperCase()))) use(o); else setNumber(o);
  };
  /* One tap: every logo is drawn, its best draft used, its colors matched to the closest threads on the chart, and the
     designs made. Anything already picked is kept, and any of it can be changed after. */
  const [auto, setAuto] = useState("");
  const live = useRef(true); useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const makeAll = async () => {
    setErr((x) => ({ ...x, auto: "" }));
    const items = { ...work.items }, threads = (chart && chart.threads) || [];
    try {
      for (const [n, g] of logos.entries()) {
        const it = items[g.id]; if (!it) throw new Error("Still reading a logo. Try again in a second.");
        if (it.charts.belt || it.charts.fob) continue;
        setAuto(logos.length > 1 ? `Drawing logo ${n + 1} of ${logos.length}…` : "Drawing the logo…");
        const o = ((it.drafts || {})[it.kind] || [])[0] || (await fetchDrafts(g, it.kind, (it.tall || {})[it.kind]))[0];
        const code = (c) => threads.find((t) => c.code && String(t.code).toUpperCase() === String(c.code).toUpperCase()) || nearestThread(threads, c.hex) || c;
        if (!threads.length && o.palette.some((c) => !c.code)) throw new Error("Your DMC chart is empty, so go through the steps once to number the colors.");
        items[g.id] = { ...it, charts: { ...it.charts, [it.kind]: { ...o, palette: o.palette.map((c) => { const t = code(c); return { code: t.code, name: t.name, hex: t.hex }; }) } } };
        if (!live.current) return;   // closed while it was drawing: nothing is made
        setWork((w) => ({ ...w, items: { ...w.items, [g.id]: items[g.id] } }));
      }
      const done = { ...work, items }, l = npLists(logos, done);
      onFinish(l, !!made && made.belt === l.belt.length && made.fob === l["key-fob"].length, done);
    } catch (e) { setAuto(""); setErr((x) => ({ ...x, auto: (e.response && e.response.data && e.response.data.error) || (e.response ? "The drawings didn't come back. Try again." : e.message) })); }
  };
  const lists = useMemo(() => npLists(logos, work), [logos, work]);
  const ready = (g) => { const it = work.items[g.id]; return !!it && !!(it.charts.belt || it.charts.fob); };
  const allReady = logos.length > 0 && logos.every(ready);
  const main = colors[0] && colors[0].hex;

  /* ---- one logo ---- */
  const logoStep = () => {
    if (!item) return <div className="npw-wait">Looking at the logo…</div>;
    const kind = item.kind, k = logo.id + kind, drafts = (item.drafts || {})[kind] || [], own = item.charts[kind];
    if (number) return <NumberThreads apiRoot={apiRoot} opt={number} bg={groundFor(number)} chart={chart} setChart={setChart} onBack={() => setNumber(null)} onDone={use} />;
    if (!own || item.redo) {
      const tall = (item.tall || {})[kind] || (kind === "belt" ? NP_BELT_TALL : 0), most = kind === "belt" ? NP_BELT_ROWS : 40;
      const setTall = (n) => patch(logo.id, (it) => ({ ...it, tall: { ...it.tall, [kind]: Math.max(8, Math.min(most, n)) } }));
      const swap = (to) => patch(logo.id, (it) => ({ ...it, kind: to }));
      return (<>
        <div className="npw-shape">
          {logo.url && <img src={logo.url} alt="" />}
          <div>
            <b>{kind === "fob" ? "Drawing it as a key fob logo, standing up" : "Drawing it as a belt logo"}</b>
            <div className="npw-two">
              <button className={kind === "belt" ? "on" : ""} disabled={!!busy[k]} onClick={() => swap("belt")}>Belt logo</button>
              <button className={kind === "fob" ? "on" : ""} disabled={!!busy[k]} onClick={() => swap("fob")}>Key fob logo</button>
            </div>
            <div className="small">Picked from the logo's shape. Tap the other one if it's wrong.</div>
          </div>
        </div>
        {busy[k] && <div className="npw-wait"><span className="npw-spin" aria-hidden="true" />Drawing it in stitches. About 20 seconds.</div>}
        {err[k] && <div className="npw-err">{err[k]}</div>}
        {drafts.length > 0 && <>
          <h4>Tap the one you like</h4>
          <div className="npw-drafts">{drafts.map((o, n) => (
            <button key={n} onClick={() => pick(o)}><DraftPic o={o} /><span className="small">{o.rows} tall, {o.cols} wide</span></button>
          ))}</div>
        </>}
        {!busy[k] && (
          <div className="npw-size">
            <span>Stitches tall</span>
            <button aria-label="Shorter" onClick={() => setTall((tall || 30) - 1)}>−</button>
            <b>{tall || "Auto"}</b>
            <button aria-label="Taller" disabled={tall >= most} onClick={() => setTall((tall || 30) + 1)}>+</button>
            <button className="npw-again" onClick={() => draw(logo, kind, tall)}>{drafts.length ? "Draw more" : "Draw it"}</button>
          </div>
        )}
        {item.redo && own && <button className="npw-link" onClick={() => patch(logo.id, (it) => ({ ...it, redo: false }))}>Keep the one I had</button>}
      </>);
    }
    const side = (product) => {
      const belt = product === "belt", o = npPlaced(item, product, true), on = !!item.on[product] && !!o, ok = npTurns(item, product);
      const src = belt ? (item.charts.belt ? "belt" : "fob") : (item.charts.fob ? "fob" : "belt"), otherKind = belt ? "belt" : "fob";
      const turn = () => change(logo.id, (it) => { const at = ok.indexOf((it.turn || {})[product] || 0); return { ...it, turn: { ...it.turn, [product]: ok[(at + 1) % ok.length] } }; });
      return (
        <div className={`npw-side ${belt ? "belt" : "fob"}${on ? "" : " off"}`}>
          <button className={"npw-on" + (on ? " on" : "")} aria-pressed={on} disabled={!o} onClick={() => change(logo.id, (it) => ({ ...it, on: { ...it.on, [product]: !on } }))}>
            {on ? `✓ On ${belt ? "belts" : "key fobs"}` : o ? `Put it on ${belt ? "belts" : "key fobs"}` : `Too big for a ${belt ? "belt" : "key fob"}`}</button>
          <div className="npw-pic">{o ? (belt ? <BeltPic o={o} bg={groundFor(o, main)} /> : <FobPic o={o} bg={groundFor(o, main)} />) : null}</div>
          {o && <div className="small">{o.rows} tall, {o.cols} wide{!belt && o.rows > NP_FOB.rows ? ". Wraps around the fold" : ""}</div>}
          <div className="npw-acts">
            {ok.length > 1 && <button onClick={turn}>⟳ Turn it</button>}
            {o && <button onClick={() => setEdit(src)}>✎ Fix stitches</button>}
            {src !== otherKind && !logo.lib && <button onClick={() => patch(logo.id, (it) => ({ ...it, kind: otherKind }))}>{belt ? "Draw it upright for belts" : "Draw it upright for key fobs"}</button>}
          </div>
        </div>
      );
    };
    return (<>
      <div className="npw-sides">{side("belt")}{side("key-fob")}</div>
      <div className="npw-foot">
        <button disabled={!(item.past || []).length} onClick={() => undo(logo.id)}>↶ Undo</button>
        <button onClick={() => setNumber(own)}>Thread numbers</button>
        {!logo.lib && <button onClick={() => patch(logo.id, (it) => ({ ...it, redo: true }))}>Pick a different draft</button>}
      </div>
    </>);
  };

  /* ---- finish ---- */
  const finishStep = () => {
    const bgs = npBackgrounds(colors.map((c) => c.hex)), alt = bgs.filter((b) => NP_ALT_BACKGROUNDS.includes(b.id)).length;
    const nb = lists.belt.length * bgs.length + (lists.belt.length > 1 ? alt : 0), nf = lists["key-fob"].length * bgs.length;
    return (<>
      <div className="npw-sum">
        {lists.belt.map((o, n) => <div key={`b${n}`} className="belt"><BeltPic o={o} bg={groundFor(o, main)} /></div>)}
        {lists["key-fob"].length > 0 && <div className="fobs">{lists["key-fob"].map((o, n) => <FobPic key={n} o={o} bg={groundFor(o, main)} />)}</div>}
      </div>
      <h4>Thread colors <span className="small">optional</span></h4>
      <NpColorPick chart={chart} value={colors} onChange={setColors} apiRoot={apiRoot} onChart={setChart} empty={emptyColors} />
      <div className="npw-count">{nb + nf ? `Makes about ${[nb && `${nb} belts`, nf && `${nf} key fobs`].filter(Boolean).join(" and ")}${lists.belt.length > 1 ? ", some alternating your logos" : ""}. They go after the headcovers and towels.` : "Every logo is turned off. Go back and put one on belts or key fobs."}</div>
      {canReplace && (
        <div className="npw-two">
          <button className={keepOld ? "" : "on"} onClick={() => setKeepOld(false)}>Replace the last set</button>
          <button className={keepOld ? "on" : ""} onClick={() => setKeepOld(true)}>Add another set</button>
        </div>
      )}
    </>);
  };
  // the same number of logos as last time: the new designs can take the places of the ones made before
  const canReplace = !!made && made.belt === lists.belt.length && made.fob === lists["key-fob"].length;
  const any = lists.belt.length + lists["key-fob"].length > 0;

  const chosen = item && item.charts[item.kind] && !item.redo && !number;
  const next = step === "logos" ? { label: "Go step by step", off: !logos.length || !!auto, on: () => go("logo", 0) }
    : step === "logo" ? { label: i + 1 < logos.length ? "Next logo" : "Next", off: !chosen, on: () => (i + 1 < logos.length ? go("logo", i + 1) : go("finish")) }
    : { label: busyText || (later ? "Save them for Design covers" : "Create the designs"), off: !any || !allReady || !!need || !!busyText, on: () => onFinish(lists, canReplace && !keepOld) };
  const back = () => (step === "finish" ? go("logo", logos.length - 1) : i > 0 ? go("logo", i - 1) : go("logos"));
  const src = edit && item && item.charts[edit];

  return (
    <div className="modal">
      <div className="box npset npw" ref={top} role="dialog" aria-label="Create needlepoint logos">
        <div className="npw-head"><h3>Create needlepoint logos</h3><button onClick={onClose} title="Your work is kept: open it again to carry on">Close</button></div>
        <div className="npw-steps">
          <button className={step === "logos" ? "on" : ""} onClick={() => go("logos")}>Logos</button>
          {logos.map((g, n) => <button key={g.id} className={step === "logo" && n === i ? "on" : ready(g) ? "done" : ""} disabled={n > 0 && !logos.slice(0, n).every(ready)} onClick={() => go("logo", n)}>{ready(g) ? "✓ " : ""}Logo {n + 1}</button>)}
          <button className={step === "finish" ? "on" : ""} disabled={!allReady} onClick={() => go("finish")}>Finish</button>
        </div>
        {resumed && step === "logos" && <div className="npw-resumed">Picked up where you left off. <button className="npw-link" onClick={onFresh}>Start over</button></div>}
        {step === "logos" && <><p className="npw-lead">Add the club's logos. Up to 3.</p>{picker()}
          {err.auto && <div className="npw-err">{err.auto}</div>}{need && <div className="npw-err">{need}</div>}</>}
        {step === "logo" && logoStep()}
        {step === "finish" && finishStep()}
        {step === "finish" && need && <div className="npw-err">{need}</div>}
        {!number && <div className="row npbatch-go">
          {step !== "logos" && <button onClick={back}>← Back</button>}
          {step === "logos" && <button className="primary" style={{ flex: 2 }} disabled={!logos.length || !logos.every((g) => work.items[g.id]) || !!auto || !!busyText || !!need} onClick={makeAll}>{auto || busyText || "✦ Generate everything"}</button>}
          <button className={step === "logos" ? "" : "primary"} style={{ flex: 1 }} disabled={next.off} onClick={next.on}>{next.label}</button>
        </div>}
      </div>
      {src && (() => {
        const fob = edit === "fob", W = NP_FOB.cols, pad = fob ? Math.max(0, Math.floor((W - src.cols) / 2)) : 2, end = fob ? Math.max(0, W - src.cols - pad) : 2;
        return (
          <NeedlepointLogoEditor apiRoot={apiRoot} heading={`Logo ${i + 1}`} title={`${club.trim() || "Logo"} ${fob ? "key fob" : "belt"} logo ${i + 1}`}
            start={{ cells: src.cells.map((r) => [...Array(pad).fill(-1), ...r, ...Array(end).fill(-1)]), palette: src.palette }}
            sizeNote="" useLabel="Use this" onClose={() => setEdit(null)}
            onUse={({ cells, palette }) => {
              if (!cells.some((r) => r.some((v) => v >= 0))) return;
              change(logo.id, (it) => ({ ...it, charts: { ...it.charts, [edit]: npTrim({ cells, palette: palette.map((p) => ({ code: p.code, name: p.name, hex: p.hex })) }) } }));
              setEdit(null);
            }} />
        );
      })()}
    </div>
  );
}

/* ---- kept in this browser, per customer, so a reload (Safari on a tablet does it) loses nothing ---- */
const DB = "hcs-np-wizard", STORE = "work";
const tx = (mode, fn) => new Promise((resolve, reject) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "key" });
  r.onerror = () => reject(r.error);
  r.onsuccess = () => { const db = r.result, t = db.transaction(STORE, mode), q = fn(t.objectStore(STORE));
    t.oncomplete = () => { resolve(q.result); db.close(); }; t.onerror = () => { reject(t.error); db.close(); }; };
});
const keyOf = (club) => club.trim().toLowerCase();
export const keepNpWork = (club, logos, work, colors) => (keyOf(club) && logos.length
  ? tx("readwrite", (s) => s.put({ key: keyOf(club), at: Date.now(), logos: logos.map(({ url, ...g }) => (g.file ? g : { ...g, url })), work, colors })).catch(() => {}) : Promise.resolve());
export const dropNpWork = (club) => (keyOf(club) ? tx("readwrite", (s) => s.delete(keyOf(club))).catch(() => {}) : Promise.resolve());
export async function loadNpWork(club) {   // work left unfinished in the last 3 days
  if (!keyOf(club)) return null;
  const r = await tx("readonly", (s) => s.get(keyOf(club))).catch(() => null);
  if (!r || Date.now() - r.at > 3 * 864e5) return null;
  return { ...r, logos: r.logos.map((g) => (g.file ? { ...g, url: URL.createObjectURL(g.file) } : g)) };
}
