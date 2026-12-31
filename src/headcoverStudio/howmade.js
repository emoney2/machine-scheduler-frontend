/* "How it's made": a short strip under each proof page so a customer reading the PDF on their own can tell how
   the cover is built - which leathers, what is pieced, stitched, embroidered, printed, punched or engraved.
   howItsMade(spec, fur) -> [{ title, line, sub, dots: [hex], icon }]; drawHowMade(ctx, items, x, y, w) draws it. */
import { fileMaterials } from "./artMaterials";

const matsOf = (spec, re) => (spec.roles || []).filter((r) => r.mat && re.test(r.label || "")).map((r) => r.mat);
const uniq = (ms) => { const seen = new Set(); return ms.filter((m) => m && !seen.has(m.id || m.hex) && seen.add(m.id || m.hex)); };
const names = (ms) => uniq(ms).map((m) => m.name).join(" · ");
const lineOf = (m) => (m && m.line && m.line !== "Printed colour" ? m.line : "Leather");
const dots = (ms) => uniq(ms).map((m) => m.hex).slice(0, 4);
const NUM = ["No", "One", "Two", "Three", "Four", "Five"];
const plural = (n, w) => `${NUM[n] || n} ${w}${n === 1 ? "" : "s"}`;

const LOGO_EMB = { title: "Logo", line: "Embroidered", icon: "logo" };   // drawn with the club's own logo

// the cover's main leather: one row naming the leather line and colour
function leatherRow(title, ms) {
  const u = uniq(ms); if (!u.length) return null;
  const lines = [...new Set(u.map(lineOf))];
  return { title, line: lines.length === 1 ? lines[0] : "Leather", sub: names(u), dots: dots(u) };
}

export function howItsMade(spec, fur, extra = {}) {
  const k = spec.kind, R = (re) => matsOf(spec, re), all = (spec.roles || []).map((r) => r.mat).filter(Boolean);
  const rows = [];
  const push = (r) => r && rows.push(r);
  switch (k) {
    case "camo": {
      const camo = R(/^camo/i), back = R(/back/i);
      push({ title: "Camo", line: `${plural(uniq(camo).length, "leather")}, hand-cut and sewn together`, dots: dots(camo) });
      push(leatherRow("Back panel", back)); push(LOGO_EMB); break;
    }
    case "stripes": {
      const st = R(/stripe/i);
      push({ title: "Stripes", line: "Hand-cut leather stripes, sewn together", dots: dots(st) });
      push(leatherRow("Leather", R(/body/i))); push(LOGO_EMB); break;
    }
    case "flag":
      push({ title: "Flag", line: "Hand-cut leather stripes, sewn together", dots: dots(R(/navy|red|white/i)) });
      push({ title: "Stars", line: "Embroidered", icon: "needle" });
      push(LOGO_EMB); break;
    case "towel":   // no leather, no fur lining
      push({ title: "Print", line: "Full-color print, edge to edge", icon: "print", dots: /painted/.test(spec.tpl || "") ? [] : dots((spec.roles || []).filter((r) => r.mat && (r.label !== "Logo" || (spec.towel && spec.towel.ink))).map((r) => r.mat)) });
      push({ title: "Logo", line: "Printed", icon: "logo" });
      return rows;
    case "stockcamo":
      push({ title: "Camo", line: "Custom printed leather", dots: dots(all) });
      push(LOGO_EMB); break;
    case "quilted": {
      const pat = String(spec.name || "").replace(/^Quilted\s*/i, "").replace(/^Fountain$/i, "Regal") || "Diamond";
      push(leatherRow("Leather", R(/leather|body/i)));
      push({ title: "Quilting", line: `${pat} quilting over a foam layer`, sub: "for a puffy, luxurious feel", icon: "needle", dots: dots(R(/thread/i)) });
      push(LOGO_EMB); break;
    }
    case "pinstripe":
      push(leatherRow("Leather", R(/leather/i)));
      push({ title: "Pinstripes", line: "Fully embroidered", sub: "every stripe sewn in thread", icon: "needle", dots: dots(R(/pinstripe/i)) });
      push(LOGO_EMB); break;
    case "diagonal":
      push(leatherRow("Leather", R(/leather/i)));
      push({ title: "Diagonal stripes", line: "Fully embroidered", sub: "every line sewn in thread", icon: "needle", dots: dots(R(/^line/i)) });
      push(LOGO_EMB); break;
    case "zigzag":
      push(leatherRow("Leather", R(/leather/i)));
      push({ title: "Zigzag", line: "Fully embroidered", sub: "a tonal zigzag over the edge of the logo", icon: "needle" });
      push(LOGO_EMB); break;
    case "perforated": {
      push(leatherRow("Leather", R(/^leather/i)));
      push({ title: "Perforation", line: "Precision-punched perforations", icon: "perf" });
      push(LOGO_EMB); break;
    }
    case "riveted":
      push(leatherRow("Leather", R(/^leather/i)));
    {
      const plate = R(/plate/i);
      push({ title: "Plate", line: "Embroidered leather plate", sub: "fixed on with four screws", dots: dots(plate) });
    }
      push(LOGO_EMB); break;
    case "colorblock":
      push({ title: "Front", line: "Two leathers, French-seamed", sub: "joined with a clean, tailored seam", dots: dots(R(/top|bottom/i)) });
      push(leatherRow("Back panel", R(/back/i))); push(LOGO_EMB); break;
    case "exotic":
      push(leatherRow("Leather", all)); push(LOGO_EMB); break;
    case "number": {
      const num = R(/^number$/i), out = R(/outline/i);
      push(leatherRow("Leather", R(/^leather/i)));
      push({ title: "Stripe & number", line: "Hand-cut leather", dots: dots([...R(/stripe/i), ...num, ...out]) });
      push(LOGO_EMB); break;
    }
    case "pattern":
      push(leatherRow("Leather", R(/background|front leather|back leather/i)));
      push({ title: "Logo pattern", line: "All-over embroidery", sub: "the logo repeated in thread", icon: "needle", dots: dots(R(/logo colour/i)) });
      break;
    case "logoscatter":
      push(leatherRow("Leather", all));
      push({ title: "Scattered logos", line: "Embroidered", sub: "the logo scattered over the front, each turned its own way", icon: "needle" });
      break;
    case "camotext":
    case "flagtext":
      push(leatherRow("Leather", R(/background/i)));
      push({ title: "Lettering", line: "Embroidered", sub: k === "camotext" ? "letters filled with camo in thread" : "letters filled with the flag in thread", icon: "needle", dots: dots(R(/camo|outline/i)) });
      push(LOGO_EMB); break;
    case "patch":
      push(leatherRow("Leather", R(/body/i)));
      push({ title: "Patch", line: "Layered leather patches", sub: "base patch sewn on, top patch over it", dots: dots(R(/patch/i)) });
      push({ title: "Logo", line: "Laser-engraved", sub: "burned into the top patch", icon: "laser" });
      break;
    case "painted":
      push({ title: "Artwork", line: "Custom printed leather", icon: "print" });
      push(leatherRow("Back / sides", R(/back/i))); push(LOGO_EMB); break;
    case "custom":   // no leather is claimed for custom art unless one was picked in Edit; the dots are the art's own colours
      if (/^Needlepoint /.test(spec.product || "")) {   // belts and key fobs: stitched by hand, no fur lining
        push({ title: "Needlepoint", line: "Hand-stitched needlepoint", sub: spec.product.replace(/^Needlepoint /, ""), icon: "needle", dots: (extra.artColors || []).map((c) => c.hex).slice(0, 4) });
        if (spec.custom && spec.custom.leatherSet) push(leatherRow("Leather", all));
        return rows.slice(0, 5);
      }
      push({ title: "Artwork", line: "Custom artwork", sub: "made from your art", icon: "print", dots: (extra.artColors || []).map((c) => c.hex).slice(0, 4) });
      if (extra.shape === "addon") push({ title: "Custom shape", line: "Add-on pieces sewn into the seam", sub: "they stand off the cover" });
      else if (extra.shape === "custom") push({ title: "Custom pattern", line: "Cut to a custom shape" });
      else if (spec.custom && spec.custom.leatherSet) push(leatherRow("Leather", all));
      else if (fileMaterials(spec).length) push(leatherRow("Leather", fileMaterials(spec).map((m) => ({ id: `${m.category}|${m.colorName}`, line: m.category, name: m.colorName, hex: m.hex || "#cfcabf" }))));
      break;
    default:
      push(leatherRow("Leather", all)); push(LOGO_EMB);
  }
  if (fur) push({ title: "Lining", line: "Fur", sub: fur.name, dots: [fur.hex] });
  return rows.slice(0, 5);
}

// little line icons for the rows without colour dots
function icon(x, kind, cx, cy, s) {
  x.save(); x.strokeStyle = "#6f6a62"; x.fillStyle = "#6f6a62"; x.lineWidth = Math.max(1.5, s * 0.07); x.lineCap = "round";
  if (kind === "needle") {   // a needle with a loop of thread
    x.beginPath(); x.moveTo(cx - s * 0.32, cy + s * 0.32); x.lineTo(cx + s * 0.3, cy - s * 0.3); x.stroke();
    x.beginPath(); x.ellipse(cx + s * 0.22, cy - s * 0.22, s * 0.06, s * 0.11, Math.PI / 4, 0, Math.PI * 2); x.stroke();
    x.beginPath(); x.moveTo(cx + s * 0.2, cy - s * 0.18); x.bezierCurveTo(cx + s * 0.45, cy + s * 0.1, cx - s * 0.1, cy + s * 0.45, cx - s * 0.36, cy + s * 0.12); x.stroke();
  } else if (kind === "perf") {   // a grid of holes
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { x.beginPath(); x.arc(cx + i * s * 0.26, cy + j * s * 0.26, s * 0.06, 0, Math.PI * 2); x.fill(); }
  } else if (kind === "screw") {   // a slotted screw head
    x.beginPath(); x.arc(cx, cy, s * 0.3, 0, Math.PI * 2); x.stroke(); x.beginPath(); x.moveTo(cx - s * 0.2, cy + s * 0.08); x.lineTo(cx + s * 0.2, cy - s * 0.08); x.stroke();
  } else if (kind === "laser") {   // a beam to a spark
    x.beginPath(); x.moveTo(cx, cy - s * 0.4); x.lineTo(cx, cy + s * 0.12); x.stroke();
    for (let a = 0; a < 6; a++) { const t = (a / 6) * Math.PI * 2; x.beginPath(); x.moveTo(cx + Math.cos(t) * s * 0.08, cy + s * 0.22 + Math.sin(t) * s * 0.08); x.lineTo(cx + Math.cos(t) * s * 0.2, cy + s * 0.22 + Math.sin(t) * s * 0.2); x.stroke(); }
  } else {   // print: a little roller
    x.strokeRect(cx - s * 0.3, cy - s * 0.25, s * 0.6, s * 0.22); x.beginPath(); x.moveTo(cx, cy - s * 0.03); x.lineTo(cx, cy + s * 0.35); x.stroke();
  }
  x.restore();
}

/** Draws the strip: a hairline, a small "HOW IT'S MADE" label, then the rows side by side. Returns its height. */
export function drawHowMade(x, items, X, Y, W, scale = 1, logo = null) {
  const s = scale, pad = 6 * s, dot = 30 * s, gap = 34 * s;
  const F = (w, px) => `${w} ${Math.round(px * s)}px "Segoe UI", Helvetica, Arial, sans-serif`;
  const fT = F(600, 20), fL = F(400, 17), fS = F(400, 16);
  const tw = (t, f) => { x.font = f; return x.measureText(String(t || "")).width; };
  // each column as wide as its own text needs; if they don't all fit, the widest ones give way first
  const lead = (it) => (it.dots && it.dots.length ? dot + (it.dots.length - 1) * dot * 0.72 : dot) + 10 * s;
  const need = items.map((it) => lead(it) + Math.max(tw(it.title, fT), tw(it.line, fL), tw(it.sub, fS)));
  let widths = need.slice(); const room = W - gap * (items.length - 1);
  while (widths.reduce((a, b) => a + b, 0) > room) { const m = Math.max(...widths), i = widths.indexOf(m); widths[i] = m - Math.max(1, (widths.reduce((a, b) => a + b, 0) - room) / 2); if (widths[i] < 120 * s) break; }
  let left0 = room - widths.reduce((a, b) => a + b, 0);   // give any room left back to columns that were cut short
  widths = widths.map((w, i) => { const add = Math.min(Math.max(0, left0), need[i] - w); if (add > 0) left0 -= add; return w + Math.max(0, add); });
  const spare = Math.max(0, room - widths.reduce((a, b) => a + b, 0)), g2 = gap + (items.length > 1 ? spare / (items.length - 1) : 0);
  x.save();
  x.strokeStyle = "#e1ddd6"; x.lineWidth = 2 * s; x.beginPath(); x.moveTo(X, Y + pad); x.lineTo(X + W, Y + pad); x.stroke();
  x.fillStyle = "#968e82"; x.font = F(600, 14); x.textBaseline = "top";
  x.fillText("HOW IT'S MADE", X, Y + 20 * s);
  let left = X;
  items.forEach((it, i) => {
    let cx = left; const cy = Y + 54 * s;
    const ds = it.dots && it.dots.length ? it.dots : null;
    if (ds) ds.forEach((h) => { x.beginPath(); x.arc(cx + dot / 2, cy + dot / 2 + 2 * s, dot / 2, 0, Math.PI * 2); x.fillStyle = h; x.fill(); x.lineWidth = 1.5 * s; x.strokeStyle = "#c8c3ba"; x.stroke(); cx += dot * 0.72; });
    else if (it.icon === "logo" && logo && logo.width) {   // the club's logo, fitted in the dot's box
      const b = dot * 1.25, k = Math.min(b / logo.width, b / logo.height), lw = logo.width * k, lh = logo.height * k;
      x.drawImage(logo, cx + (dot - lw) / 2, cy + 2 * s + (dot - lh) / 2, lw, lh);
    } else icon(x, it.icon === "logo" ? "needle" : it.icon || "needle", cx + dot / 2, cy + dot / 2 + 2 * s, dot);
    const tx = left + lead(it), maxW = left + widths[i] - tx;
    const fit = (t, f) => { x.font = f; let u = String(t || ""); if (x.measureText(u).width <= maxW + 0.5) return u; while (u.length > 3 && x.measureText(u + "…").width > maxW) u = u.slice(0, -1); return u.trimEnd() + "…"; };
    x.fillStyle = "#151515"; x.fillText(fit(it.title, fT), tx, cy - 3 * s);
    x.fillStyle = "#4a4640"; x.fillText(fit(it.line, fL), tx, cy + 23 * s);
    if (it.sub) { x.fillStyle = "#8c867c"; x.fillText(fit(it.sub, fS), tx, cy + 46 * s); }
    left += widths[i] + g2;
  });
  x.restore();
  return 120 * s;
}
