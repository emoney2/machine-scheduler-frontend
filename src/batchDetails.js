/* What "Enter all orders" needs to know about a design beyond the order form's own autofill.
   Kept out of headcoverStudio/ on purpose: a change to any file in there makes every portal picture redraw. */
import { loadStudioData, createStudio } from "./headcoverStudio/engine";
import { studioDataBase } from "./headcoverStudio/dataBase";
import { unpackSpec } from "./headcoverStudio/sessions";
import { API_ROOT } from "./apiRoot";
import { leatherParts, countMarkers, MARKERS, splitFrontBack } from "./batchParts";

let studioP = null;
const studio = () => (studioP = studioP || studioDataBase().then(loadStudioData).then(createStudio).catch((e) => { studioP = null; throw e; }));
const dataUrlToBlob = async (u) => (await fetch(u)).blob();
async function customArtFlat(C) {
  const res = await fetch(`${API_ROOT}/headcover-studio/custom-art/${encodeURIComponent(C.fileId)}`, { credentials: "include" });
  if (!res.ok) throw new Error("The custom art couldn't be loaded from Drive.");
  return res.blob();
}

/**
 * Entering many orders at once (BatchOrders.jsx): what the order form needs beyond orderInfoFromSession.
 * @returns {Promise<object>} { kind, name, lines, front: [{category,colorName,pct}], back, customShape, artStatus }
 */
export async function batchDetails(common, design, full) {
  const S = await studio(), recipe = design.studio, spec = unpackSpec(recipe.spec, S.matById);
  if (!spec) throw new Error("A material in this design is no longer in the studio catalog.");
  const C = spec.kind === "custom" ? spec.custom || {} : null;
  const out = { kind: spec.kind, name: String(spec.name || ""), lines: [], front: [], back: null, customShape: "", artStatus: C ? C.status || "sketch" : "final" };
  const tag = (m) => ({ category: m.line || "", colorName: m.name || "" });
  if (C) {
    const named = design.materials || [];
    out.front = named.map((m) => ({ category: m.category, colorName: m.colorName, name: m.name, pct: named.length === 1 ? 100 : null }));
    out.back = full && named.length === 1 ? { ...named[0] } : null;
    out.lines = named.map((m) => m.category);
    out.customShape = S.customShapeOf(C, []);
    if (!out.customShape && C.shape !== "trim" && C.fileId && !C.auto && !S.isNeedlepoint(spec.product)) {   // art drawn past the pattern (ears and such)
      try {
        const bmp = await createImageBitmap(await customArtFlat(C));
        S.setCustomArt(C.fileId, bmp);
        const r = await S.renderSpec(spec, { fur: S.furs[0], logoScale: 1 });
        out.customShape = (r && r.outside && r.outside.shape) || "";
      } catch (e) { console.warn("Custom shape check:", e); out.customShape = "unknown"; }
    }
    return out;
  }
  const parts = leatherParts(spec);
  let areas = null;
  // the leather under the perforations is a whole piece, not what shows through the holes: its % is asked
  if (new Set(parts.map((p) => p.mat.id)).size > 1 && spec.kind !== "perforated") {
    if (common.logoDataUrl) await S.restoreLogo(await dataUrlToBlob(common.logoDataUrl));
    const marked = { ...spec, roles: spec.roles.map((r) => {
      const i = parts.indexOf(r);
      return i < 0 ? r : { ...r, mat: { id: `marker-${i}`, name: r.label, line: "Marker", hex: MARKERS[i], rgb: [1, 3, 5].map((k) => parseInt(MARKERS[i].slice(k, k + 2), 16)), solid: true } };
    }) };
    const r = await S.renderFlat(marked, { oneColor: !!recipe.oneColor, logoScale: recipe.logoScale || 1, fur: S.furs[0] }, 60);
    if (r && r.flat) {
      const f = r.flat;
      areas = countMarkers(f.getContext("2d").getImageData(0, 0, f.width, f.height).data, MARKERS.slice(0, parts.length));
      if (!areas.some((n) => n > 0)) areas = null;
    }
  }
  const fb = splitFrontBack(parts, areas, full);
  out.front = fb.front.map((x) => ({ ...tag(x.mat), pct: x.pct }));
  out.back = fb.back ? tag(fb.back) : null;
  out.lines = parts.map((p) => p.mat.line || "");
  return out;
}
