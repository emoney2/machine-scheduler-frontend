// Rebuild a Headcover Studio design's production flat from its saved recipe (stored in the presentation PDF),
// so print-size flats are only ever made for designs that get ordered, on the computer that submits the order.
import { loadStudioData, createStudio, canvasToBlob, pngWithDpi } from "./engine";
import { studioDataBase } from "./dataBase";
import { unpackSpec, packSpec } from "./sessions";
import { API_ROOT } from "../apiRoot";

let studioP = null;
const studio = () => (studioP = studioP || studioDataBase().then(loadStudioData).then(createStudio).catch((e) => { studioP = null; throw e; }));

const dataUrlToBlob = async (u) => (await fetch(u)).blob();

// custom art: the uploaded layout (kept full size in Drive) is the production flat as it is
async function customArtFlat(C) {
  if (!C.fileId) throw new Error("This custom design has no art file.");
  const res = await fetch(`${API_ROOT}/headcover-studio/custom-art/${encodeURIComponent(C.fileId)}`, { credentials: "include" });
  if (!res.ok) throw new Error("The custom art couldn't be loaded from Drive.");
  const b = await res.blob();   // the server already wrote its dpi into the PNG
  return b.type === "image/png" ? b : new Blob([b], { type: "image/png" });
}

/**
 * @param {object} common   manifest "studio" block: { club, logoMap, ... } plus logoDataUrl / courseDataUrl from the PDF
 * @param {object} recipe   the design's "studio" block: { spec, oneColor, logoScale, furId }
 * @param {number} dpi      300 = the size of the Photoshop flats
 * @returns {Promise<Blob>} PNG stamped with its dpi
 */
export async function rebuildFlat(common, recipe, dpi = 300) {
  if (!common || !recipe || !recipe.spec) throw new Error("This design has no studio recipe.");
  if (recipe.spec.kind === "custom") return customArtFlat(recipe.spec.custom || {});
  const S = await studio();
  if (!common.logoDataUrl) throw new Error("The studio logo is missing from this PDF.");
  await S.restoreLogo(await dataUrlToBlob(common.logoDataUrl));
  S.setLogoColors(common.logoMap || []);
  await S.setCourse(common.courseDataUrl ? await dataUrlToBlob(common.courseDataUrl) : null);
  S.setClubName(common.club || "");
  const spec = unpackSpec(recipe.spec, S.matById);
  if (!spec) throw new Error("A material in this design is no longer in the studio catalog.");
  const fur = (recipe.furId && S.furs.find((f) => f.id === recipe.furId)) || S.furs[0] || null;
  const r = await S.renderFlat(spec, { oneColor: !!recipe.oneColor, logoScale: recipe.logoScale || 1, fur }, dpi);
  if (!r || !r.flat) throw new Error("Couldn't draw that design.");
  const blob = await canvasToBlob(r.flat);
  r.flat.width = r.flat.height = 0;   // free the big canvas
  return pngWithDpi(blob, r.dpi);
}

// The same design on another product (a customer approved the Driver design on a Fairway too): what the Studio's
// "Add products" does (sameDesignFor / sameDesignOn in HeadcoverStudio.jsx; keep the two in step).
const SAME_KEYS_SKIP = new Set(["tpl", "product", "design", "name", "roles", "kind", "cw", "numberSlot", "custom", "logoAt"]);
/**
 * @param {object} common    manifest "studio" block (logo, logoMap, club)
 * @param {object} recipe    the design's "studio" block from the PDF
 * @param {string} product   e.g. "Fairway"
 * @param {object} settings  the saved session's settings ({ slots: [material ids], swapped })
 * @returns {Promise<object|null>} a recipe for that product ({ ...recipe, spec }), or null when the design doesn't go on it
 */
export async function recipeForProduct(common, recipe, product, settings) {
  if (!recipe || !recipe.spec) return null;
  if (recipe.spec.product === product) return recipe;
  if (recipe.spec.kind === "custom") return null;   // custom art is drawn for one product
  const S = await studio();
  if (common.logoDataUrl) await S.restoreLogo(await dataUrlToBlob(common.logoDataUrl));
  S.setLogoColors(common.logoMap || []);
  await S.setCourse(common.courseDataUrl ? await dataUrlToBlob(common.courseDataUrl) : null);
  S.setClubName(common.club || "");
  const src = unpackSpec(recipe.spec, S.matById);
  if (!src) return null;
  const slots = ((settings && settings.slots) || [null, null, null, null]).map((id) => (id ? S.matById(id) || null : null));
  const plan = await S.plan({ slots, swapped: !!(settings && settings.swapped), products: [product], variant: 0 });
  const same = (x) => x.kind === src.kind && (src.kind !== "quilted" || (x.quilt && src.quilt && x.quilt.pattern === src.quilt.pattern))
    && (!["stockcamo", "camotext"].includes(src.kind) || x.name === src.name);
  const cands = plan.filter(same), cand = cands.find((x) => x.cw === src.cw) || cands[0];
  if (!cand) return null;
  const roles = cand.roles.map((r, i) => { const m = src.roles.find((q) => q.label === r.label) || src.roles[i]; return m && m.mat ? { ...r, mat: m.mat } : r; });
  const sp = { ...cand, roles };
  Object.keys(src).forEach((k) => { if (!SAME_KEYS_SKIP.has(k) && src[k] !== undefined) sp[k] = src[k]; });
  if (src.kind === "number" && cand.number) {
    const t = String((src.number && src.number.text) || "").trim();
    sp.number = { ...src.number, text: /^[0-9X]$/i.test(t) || !t ? cand.number.text : t };
  }
  return { ...recipe, spec: packSpec(sp) };
}
