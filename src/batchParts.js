/* Which leathers a design is made of, and about how much of each, for entering many orders at once.
   partShares counts the design's own pattern: it is drawn once with a plain marker colour in place of each leather,
   so the size of every piece is measured, not guessed from the picture. */

const THREAD = {   // parts that are embroidered: not a leather, so never a material on the order
  quilted: /quilt thread/i, pinstripe: /pinstripe/i, pattern: /logo colour/i, diagonal: /^line/i, tartan: /thread/i,
  camotext: /camo|outline/i, flagtext: /outline/i, argyle: /diamonds|overcheck/i, houndstooth: /tooth/i, racing: /stripes|pinline/i,
};
export const PRINTED_KINDS = new Set(["stockcamo", "painted"]);
export const isBackPart = (label) => /^back/i.test(label || "");
export const MARKERS = ["#17f3c9", "#f317a1", "#c9f317", "#4b17f3", "#f39217", "#17a1f3", "#8b3a62"];

/** The design's leather parts: [{ label, mat }]. Thread, printed colours and the tote's handles aren't in it. */
export function leatherParts(spec) {
  if (!spec || spec.kind === "towel") return [];
  if (spec.kind === "custom" && !(spec.custom && spec.custom.leatherSet)) return [];
  const thread = THREAD[spec.kind];
  return (spec.roles || []).filter((r) => r.mat && r.label !== "Handles" && r.mat.line !== "Printed colour" && !(thread && thread.test(r.label)));
}

/** Pixels per marker colour. data: RGBA bytes. */
export function countMarkers(data, hexes) {
  const rgb = hexes.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))), n = hexes.map(() => 0);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    for (let k = 0; k < rgb.length; k++) {
      const c = rgb[k];
      if (Math.abs(data[i] - c[0]) < 14 && Math.abs(data[i + 1] - c[1]) < 14 && Math.abs(data[i + 2] - c[2]) < 14) { n[k]++; break; }
    }
  }
  return n;
}

/** Whole numbers that add up to 100; anything under half a percent is dropped (0). */
export function toPercents(areas) {
  const sum = areas.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return areas.map(() => null);
  const exact = areas.map((a) => (a / sum) * 100), out = exact.map((x) => (x < 0.5 ? 0 : Math.max(1, Math.floor(x))));
  const order = exact.map((x, i) => [x - Math.floor(x), i]).filter(([, i]) => out[i]).sort((a, b) => b[0] - a[0]);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length) { out[order[k][1]]++; left--; }
  while (left < 0) { out[out.indexOf(Math.max(...out))]--; left++; }
  return out;
}

/**
 * The order's material lines from the parts and their measured areas.
 * "Full" products keep the back on its own line (Back Material), so the back isn't counted in the front's percentages.
 * @returns {{ front: [{ mat, pct }], back: object|null }}   pct null = has to be asked
 */
export function splitFrontBack(parts, areas, full) {
  if (!parts.length) return { front: [], back: null };
  const backI = parts.findIndex((p) => isBackPart(p.label));
  const back = full ? (backI >= 0 ? parts[backI].mat : parts[0].mat) : null;
  let a = areas ? areas.slice() : null, use = parts.map((p, i) => i);
  if (full && backI >= 0 && parts.length > 1) use = use.filter((i) => i !== backI);
  else if (full && a && parts.length > 1) a[0] = Math.max(0, a[0] - a.reduce((x, y) => x + y, 0) / 2);   // the plain back is half the pattern
  const mats = [], sums = [];
  use.forEach((i) => {
    const k = mats.findIndex((m) => m.id === parts[i].mat.id);
    if (k < 0) { mats.push(parts[i].mat); sums.push(a ? a[i] : 0); } else if (a) sums[k] += a[i];
  });
  const pct = mats.length === 1 ? [100] : a ? toPercents(sums) : mats.map(() => null);
  return { front: mats.map((mat, i) => ({ mat, pct: pct[i] })).filter((x) => x.pct !== 0), back };
}
