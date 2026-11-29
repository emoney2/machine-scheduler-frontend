// Rebuild a Headcover Studio design's production flat from its saved recipe (stored in the presentation PDF),
// so print-size flats are only ever made for designs that get ordered, on the computer that submits the order.
import { loadStudioData, createStudio, canvasToBlob, pngWithDpi } from "./engine";
import { unpackSpec } from "./sessions";

const DATA_BASE = `${process.env.PUBLIC_URL || ""}/headcover-studio`;
let studioP = null;
const studio = () => (studioP = studioP || loadStudioData(DATA_BASE).then(createStudio).catch((e) => { studioP = null; throw e; }));

const dataUrlToBlob = async (u) => (await fetch(u)).blob();

/**
 * @param {object} common   manifest "studio" block: { club, logoMap, ... } plus logoDataUrl / courseDataUrl from the PDF
 * @param {object} recipe   the design's "studio" block: { spec, oneColor, logoScale, furId }
 * @param {number} dpi      300 = the size of the Photoshop flats
 * @returns {Promise<Blob>} PNG stamped with its dpi
 */
export async function rebuildFlat(common, recipe, dpi = 300) {
  if (!common || !recipe || !recipe.spec) throw new Error("This design has no studio recipe.");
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
