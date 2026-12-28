import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";
import {
  FLAT_DPI, PATTERNS, artPieces, bestProduct, fitToPattern, isIllustratorFile, isPictureFile, loadPattern, openArt,
  patternProduct, pictureCanvas, renderPage, usesOwnPatterns,
} from "./artOnPattern";

const toBlob = (c) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The flat couldn't be saved."))), "image/png"));
const small = (c, side = 1100) => {
  const k = Math.min(1, side / Math.max(c.width, c.height)), t = document.createElement("canvas");
  t.width = Math.max(1, Math.round(c.width * k)); t.height = Math.max(1, Math.round(c.height * k));
  const x = t.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, t.width, t.height); x.imageSmoothingQuality = "high"; x.drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL("image/jpeg", 0.9);
};
const inches = (n) => `${Math.round(n * 10) / 10}"`;
const isPdf = (f) => !!f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
const baseName = (n) => String(n || "layout").replace(/\.[a-z0-9]{2,5}$/i, "");
let serial = 0;

/**
 * Illustrator / EPS layouts on the order form. Each one becomes a 300 dpi flat on JR & Co.'s cut pattern (or, when that
 * is what's wanted, the file's own drawing), attached as an ordinary production file. The original goes in the order's
 * folder once the order has its number.
 */
export function useOrderArt({ company, product, onProduct, setProdFiles, setProdPreviews, urlsRef }) {
  const [arts, setArts] = useState([]);
  const live = useRef(new Map());   // id -> the working data (page drawing, pieces, finished files)
  const form = useRef({}); form.current = { company, product, onProduct };
  const patch = useCallback((id, p) => setArts((l) => l.map((a) => (a.id === id ? { ...a, ...p } : a))), []);

  // the attached file for one layout: swapped in place, or taken away
  const attach = useCallback((id, file) => {
    const swap = (list, item) => { const at = list.findIndex((x) => x.artId === id); if (!item) return list.filter((x) => x.artId !== id); return at < 0 ? [...list, item] : list.map((x, i) => (i === at ? item : x)); };
    if (file) file.artId = id;
    let preview = null;
    if (file) { const url = URL.createObjectURL(file); urlsRef.current.add(url); preview = { url, type: "image/png", name: file.name, artId: id }; }
    setProdFiles((l) => swap(l, file));
    setProdPreviews((l) => { const was = l.find((x) => x.artId === id); if (was) { URL.revokeObjectURL(was.url); urlsRef.current.delete(was.url); } return swap(l, preview); });
  }, [setProdFiles, setProdPreviews, urlsRef]);

  const run = useCallback(async (id) => {
    const w = live.current.get(id); if (!w) return;
    const turn = (w.turn = (w.turn || 0) + 1), stale = () => w.turn !== turn || !live.current.has(id);
    patch(id, { busy: w.pageArt ? "Fitting it to your pattern…" : "Reading the file…", error: "" });
    await new Promise((r) => setTimeout(r, 30));   // let the message show before the heavy work
    try {
      if (!w.doc && !w.picture) {
        if (isPictureFile(w.source)) w.picture = true; else w.doc = await openArt(w.source);
        if (stale()) return;
      }
      if (!w.pageArt) {
        w.pageImg = w.picture ? { canvas: await pictureCanvas(w.source), wIn: 0 } : await renderPage(w.doc, w.page);
        if (stale()) return;
        w.pageArt = artPieces(w.pageImg.canvas); w.best = null; w.asIs = null; w.fits = {};
        patch(id, { before: small(w.pageImg.canvas), pages: w.doc ? w.doc.pages.length : 1, page: w.page });
      }
      const F = form.current, said = patternProduct(F.product);
      if (said !== null && !w.best) { w.best = await bestProduct(w.pageArt); if (stale()) return; }
      const looks = w.best && w.best.score > 0.93 ? w.best.product : "";
      const named = patternProduct(w.source.name);
      const prod = said === null ? null : said || named || looks || null;
      w.product = prod;
      if (prod && !String(F.product || "").trim()) F.onProduct(prod);   // nothing picked yet: the layout says what it is
      const key = `${prod}|${w.back ? 1 : 0}`;
      if (prod && !w.fits[key]) {
        const pat = await loadPattern(prod); if (stale()) return;
        const r = fitToPattern(w.pageImg, w.pageArt, pat, { back: w.back }), { pngWithDpi } = await import("./headcoverStudio/engine");
        const after = small(r.canvas), blob = r.kind === "exact" ? null : await pngWithDpi(await toBlob(r.canvas), FLAT_DPI);
        if (r.canvas !== w.pageImg.canvas) r.canvas.width = r.canvas.height = 0;
        w.fits = { [key]: { kind: r.kind, notes: r.notes, after, blob, panels: pat.panels.length, score: r.score || 0 } };
        if (stale()) return;
      }
      const fit = prod ? w.fits[key] : null;
      // Ow&Co. has its own patterns, and a loose logo isn't a layout: those stay as they came unless asked
      const own = usesOwnPatterns(F.company), logo = !!fit && fit.kind === "artwork" && !w.pageArt.full;
      const use = !fit || fit.kind === "exact" ? "asis" : w.use || (own || logo ? "asis" : "fit");
      let blob = use === "fit" ? fit.blob : null;
      if (!blob && w.picture) blob = w.source;
      if (!blob) {
        if (!w.asIs) { const { pngWithDpi } = await import("./headcoverStudio/engine"), c = w.pageImg.canvas; w.asIs = await pngWithDpi(await toBlob(c), Math.round(c.width / w.pageImg.wIn)); }
        blob = w.asIs;
      }
      if (stale()) return;
      const name = use === "fit" ? `${baseName(w.source.name)} on ${prod} pattern.png` : w.picture ? w.source.name : `${baseName(w.source.name)}.png`;
      attach(id, new File([blob], name, { type: w.picture && use !== "fit" ? w.source.type || "image/png" : "image/png" }));
      patch(id, { busy: "", product: prod, noPattern: said === null, fit: fit && { kind: fit.kind, notes: fit.notes, after: fit.after }, use, own, logo, twoSided: /full/i.test(F.product || "") || !F.product,
        looks: prod && looks && looks !== prod && w.best.score > fit.score + 0.06 ? looks : "" });
    } catch (e) {
      if (stale()) return;
      console.warn("[order art]", e);
      attach(id, w.picture ? w.source : null);   // a picture stays attached as it was; an unreadable Illustrator file isn't
      patch(id, { busy: "", error: e.message || "That file couldn't be read." });
    }
  }, [attach, patch]);

  const add = useCallback((source, { replace = null, use = null } = {}) => {
    const id = `art${++serial}`;
    live.current.set(id, { source, page: 1, use, back: false });
    if (replace) {   // a picture or PDF already attached: this takes its place
      const tag = (l, at) => l.map((x, i) => { if (i !== at) return x; if (x instanceof File) { x.artId = id; return x; } return { ...x, artId: id }; });
      setProdFiles((l) => tag(l, l.indexOf(source)));
      setProdPreviews((l) => tag(l, l.indexOf(replace)));
    }
    setArts((l) => [...l, { id, name: source.name, busy: "Reading the file…", page: 1, pages: 1 }]);
    run(id);
  }, [run, setProdFiles, setProdPreviews]);

  const change = useCallback((id, p) => {   // use / back / page
    const w = live.current.get(id); if (!w) return;
    Object.assign(w, p); if (p.page) { w.pageArt = null; w.use = null; }
    run(id);
  }, [run]);
  const remove = useCallback((id) => { live.current.delete(id); attach(id, null); setArts((l) => l.filter((a) => a.id !== id)); }, [attach]);
  const clear = useCallback(() => { live.current.clear(); setArts([]); }, []);

  // the product (or the customer) changed after a layout was added: fit it again
  useEffect(() => {
    if (!live.current.size) return undefined;
    const t = setTimeout(() => live.current.forEach((w, id) => {
      const key = `${patternProduct(product)}|${/full/i.test(product || "")}|${usesOwnPatterns(company)}`; if (w.formKey === key) return; w.formKey = key; run(id);
    }), 700);
    return () => clearTimeout(t);
  }, [product, company, arts.length, run]);

  /** The Illustrator / EPS files themselves, kept in the order's folder. */
  const originals = () => [...live.current.values()].map((w) => w.source).filter(isIllustratorFile);

  return { arts, add, change, remove, clear, originals, busy: arts.some((a) => a.busy) };
}

export async function saveOriginals(order, files) {
  const fd = new FormData(); files.forEach((f) => fd.append("files", f, f.name));
  await axios.post(`${API_ROOT}/orders/${encodeURIComponent(order)}/original-art`, fd, { withCredentials: true, timeout: 600000 });
}
/** Pictures and plain PDFs can be put on the pattern too, when the product has one. */
export const canFit = (file, product) => (isPictureFile(file) || isPdf(file)) && patternProduct(product) !== null;

const TONE = { good: ["#f0fdf4", "#86efac", "#166534"], info: ["#eff6ff", "#93c5fd", "#1e40af"], warn: ["#fffbeb", "#fbbf24", "#92400e"], bad: ["#fef2f2", "#fca5a5", "#991b1b"] };

function story(a) {   // -> [tone, headline, lines]
  if (a.error) return ["bad", "Not attached", [a.error]];
  if (a.noPattern) return ["info", "Attached as it came", ["This product isn't checked against a cut pattern."]];
  if (!a.product) return ["info", "Attached as it came", ["Pick the product and it will be checked against that cut pattern."]];
  const { kind, notes: n } = a.fit, P = a.product, lines = [];
  if (kind === "exact") return [a.looks ? "warn" : "good", `Matches your ${P} pattern`, ["Nothing was changed."]];
  if (a.use === "asis") return [a.own || a.logo ? "info" : "warn", "Using the file as it came",
    [a.own ? "Ow&Co. has its own patterns, so it wasn't changed." : a.logo ? "This looks like a logo or loose artwork, not a cut layout, so it wasn't changed." : `It isn't lined up with your ${P} pattern.`]];
  if (n.sizes && kind !== "artwork") lines.push(`The front was ${inches(n.sizes.file[0])} x ${inches(n.sizes.file[1])}. Yours is ${inches(n.sizes.pattern[0])} x ${inches(n.sizes.pattern[1])}.`);
  if (n.flipped) lines.push("It was upside down, so it was turned over.");
  if (kind === "reshaped") {
    if (n.trimmed >= 0.15) lines.push(`Up to ${inches(n.trimmed)} was trimmed where it ran past your cut line.`);
    if (n.filled >= 0.15) lines.push(`Up to ${inches(n.filled)} was filled in with the edge colour where it fell short.`);
  }
  if (kind === "artwork") lines.push("There's no cut layout in it, so it covers the front and is trimmed to shape.");
  if (n.missing && a.twoSided) lines.push(kind === "artwork" ? "The back is empty." : `The file is missing ${n.missing === 1 ? "a piece (such as the back)" : `${n.missing} pieces`}, so that part is empty.`);
  if (n.spare) lines.push("The file has more pieces than the pattern. The first ones were used.");
  if (n.sharp < 150) lines.push(`The picture is only ${n.sharp} dpi at this size, so it will look soft.`);
  if (kind === "resized") return [a.looks || n.sharp < 150 || (n.missing && a.twoSided) ? "warn" : "good", `Resized to your ${P} pattern`, lines];
  return ["warn", kind === "artwork" ? `Put on the front of your ${P} pattern` : `Reshaped to your ${P} pattern. Check it before you submit`, lines];
}

const btn = { padding: "4px 10px", fontSize: 12, fontWeight: 600, borderRadius: 6, border: "1px solid #9ca3af", background: "#fff", color: "#111827", cursor: "pointer" };

export function OrderArtCards({ art }) {
  const [zoom, setZoom] = useState(null);
  if (!art.arts.length) return null;
  const shot = (src, label, on) => (
    <figure style={{ margin: 0, flex: "1 1 150px", minWidth: 0 }}>
      <img src={src} alt={label} onClick={() => setZoom(src)} style={{ width: "100%", height: 170, objectFit: "contain", background: "#fff", border: on ? "2px solid #111827" : "1px solid #d1d5db", borderRadius: 6, cursor: "zoom-in", boxSizing: "border-box" }} />
      <figcaption style={{ fontSize: 12, textAlign: "center", fontWeight: on ? 700 : 400 }}>{label}{on ? " (used)" : ""}</figcaption>
    </figure>
  );
  return (
    <>
      {art.arts.map((a) => {
        const [tone, head, lines] = a.busy ? ["info", a.busy, []] : story(a), [bg, edge, ink] = TONE[tone];
        const fitted = !a.busy && !a.error && a.fit && a.fit.kind !== "exact";
        return (
          <div key={a.id} data-testid="order-art" style={{ background: bg, border: `2px solid ${edge}`, borderRadius: 8, padding: "0.65rem 0.8rem", marginBottom: "0.6rem", fontSize: "0.88rem" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0 }} role="status">
                <div style={{ fontWeight: 700, color: ink }}>{head}</div>
                <div style={{ fontSize: 12, color: "#4b5563", overflowWrap: "anywhere" }}>{a.name}</div>
              </div>
              <button type="button" aria-label={`Remove ${a.name}`} onClick={() => art.remove(a.id)} style={{ border: "none", background: "transparent", fontSize: "1rem", cursor: "pointer" }}>×</button>
            </div>
            {!a.busy && a.looks && <div style={{ marginTop: 6, fontWeight: 600, color: TONE.warn[2] }}>This looks drawn for a {a.looks}, not a {a.product}. Check the product on the order.</div>}
            {lines.map((t) => <div key={t} style={{ marginTop: 4 }}>{t}</div>)}
            {!a.error && a.before && (
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", opacity: a.busy ? 0.5 : 1 }}>
                {shot(a.before, "Original file", fitted && a.use === "asis")}
                {fitted && shot(a.fit.after, "On your pattern", a.use === "fit")}
              </div>
            )}
            {!a.busy && !a.error && (fitted || a.pages > 1) && (
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" }}>
                {fitted && <button type="button" style={btn} onClick={() => art.change(a.id, { use: a.use === "fit" ? "asis" : "fit" })}>{a.use === "fit" ? "Use the original as it came" : `Put it on my ${a.product} pattern`}</button>}
                {fitted && a.use === "fit" && a.fit.kind === "artwork" && a.fit.notes.missing > 0 && (
                  <button type="button" style={btn} onClick={() => art.change(a.id, { back: true })}>Put it on the back too</button>
                )}
                {a.pages > 1 && (
                  <label style={{ fontSize: 12 }}>Artboard{" "}
                    <select value={a.page} onChange={(e) => art.change(a.id, { page: Number(e.target.value) })}>
                      {Array.from({ length: a.pages }, (_, i) => <option key={i} value={i + 1}>{i + 1} of {a.pages}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
          </div>
        );
      })}
      {zoom && (
        <div role="dialog" aria-label="Larger view" onClick={() => setZoom(null)} style={{ position: "fixed", inset: 0, zIndex: 5000, background: "rgba(0,0,0,.75)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-out" }}>
          <img src={zoom} alt="" style={{ width: "min(92vw, 1100px)", maxHeight: "92vh", objectFit: "contain", background: "#fff" }} />
        </div>
      )}
    </>
  );
}
export { isIllustratorFile, PATTERNS };
