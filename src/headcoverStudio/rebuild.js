// Rebuild a Headcover Studio design's production flat from its saved recipe (stored in the presentation PDF),
// so print-size flats are only ever made for designs that get ordered, on the computer that submits the order.
import { loadStudioData, createStudio, canvasToBlob, pngWithDpi, isFairwayBarrel } from "./engine";
import { studioDataBase } from "./dataBase";
import { unpackSpec, packSpec } from "./sessions";
import { fileMaterials } from "./artMaterials";
import { API_ROOT } from "../apiRoot";
import { matchInventory } from "./inventory";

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
// a main + secondary logo design laid out on another product: drawn from the uploaded art at print size
async function autoArtFlat(spec, dpi) {
  const C = spec.custom || {}, S = await studio();
  const src = await customArtFlat({ fileId: C.auto.from });   // the full-size uploaded layout
  const bmp = await createImageBitmap(src);
  S.setCustomArt(C.auto.from, bmp);
  const flat = await S.autoFlat(spec, dpi);
  if (!flat) throw new Error(`This art couldn't be laid out on the ${spec.product}.`);
  const blob = await canvasToBlob(flat);
  flat.width = flat.height = 0;
  return pngWithDpi(blob, dpi);
}

export async function rebuildFlat(common, recipe, dpi = 300) {
  if (!common || !recipe || !recipe.spec) throw new Error("This design has no studio recipe.");
  if (recipe.spec.kind === "custom" && recipe.spec.custom && recipe.spec.custom.auto) return autoArtFlat(recipe.spec, dpi);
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
  if (r.photo) {   // a painted towel: a picture this big is a JPEG, small enough to email to the printer
    const jpg = new Uint8Array(await (await new Promise((res, rej) => r.flat.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't save that towel."))), "image/jpeg", 0.93))).arrayBuffer());
    r.flat.width = r.flat.height = 0;
    if (jpg[2] === 0xff && jpg[3] === 0xe0) { jpg[13] = 1; jpg[14] = jpg[16] = r.dpi >> 8; jpg[15] = jpg[17] = r.dpi & 255; }   // its dpi, so it opens at print size
    return new Blob([jpg], { type: "image/jpeg" });
  }
  const blob = await canvasToBlob(r.flat);
  r.flat.width = r.flat.height = 0;   // free the big canvas
  return pngWithDpi(blob, r.dpi);
}

/**
 * Circle Patch orders: the laser files, drawn from the design exactly as the Studio shows it (its Edit engraving too).
 * @param {object} design  the order form's design: { studio, materials: [{ part, name, colorName }] }
 * @returns {Promise<File[]>} two cut circles, the engraving in a sheet of 6, and the two LightBurn files; [] when it isn't a circle patch
 */
export async function patchLaserFiles(common, design, order) {
  const recipe = design && design.studio;
  if (!common || !recipe || !recipe.spec || recipe.spec.kind !== "patch") return [];
  if (!common.logoDataUrl) throw new Error("The studio logo is missing from this design.");
  const S = await studio();
  await S.restoreLogo(await dataUrlToBlob(common.logoDataUrl));
  S.setLogoColors(common.logoMap || []);
  S.setClubName(common.club || "");
  const d = await S.patchFiles(recipe.spec);
  if (!d) throw new Error("The patch couldn't be drawn.");
  // the leather's shop name in the file name ("Luscious-White"), or the Studio's name for it
  const mat = (label) => {
    const role = (recipe.spec.roles || []).find((r) => r.label === label), m = role && S.matById(role.id), all = design.materials || [];
    const x = all.find((q) => q.part === label) || (m && all.find((q) => q.colorName === m.name && q.category === m.line)) || {};
    const t = String(x.name || x.colorName || (m && m.name) || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return t ? `_${t}` : "";
  };
  const file = (name, text) => new File([text], `${order}_${name}.dxf`, { type: "application/dxf" });
  const laser = (step, text) => new File([text], `LASER-${order}-${step}.lbrn2`, { type: "application/xml" });   // the names JR Scan opens
  return [file(`Cut_Base-Patch${mat("Bottom patch")}`, d.base), file(`Cut_Top-Patch${mat("Top patch")}`, d.top), file("Engraving_Sheet-of-6", d.engraving),
    laser("JIG", d.jig), laser("ENGRAVE", d.engrave)];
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
  if (recipe.spec.kind === "towel" || product === "Printed Towel") return null;   // a towel's print only goes on a towel
  if (recipe.spec.kind === "custom") {   // main + secondary logo art: laid out on the product by the studio's rules
    const S = await studio();
    const sp = S.autoSpecFor(recipe.spec, product);
    return sp ? { ...recipe, spec: sp } : null;
  }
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

/* ---------- Start orders from a Client Portal approval, straight from the saved Studio session ----------
   The session (saved under the design number) has every design, the logo and the club's colours, so this works
   whatever the customer folder is called and for products that were never in the PDF. */
const slugOf = (p) => String(p || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const titleOf = (spec) => String(spec.design || "").replace(new RegExp(`^${String(spec.product).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*·\\s*`), "");
async function inventoryMaps(S) {
  try {
    const base = await studioDataBase();
    const [inv, over] = await Promise.all([
      fetch(`${API_ROOT}/headcover-studio/materials`, { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`${base}/swatches/inventory-map.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    if (!inv) return { mat: {}, fur: {} };
    return { mat: matchInventory(S.materials, inv.materials || [], over || {}, "material") || {},
      fur: matchInventory(S.furs, (inv.furs || []).map((n) => ({ name: n })), over || {}, "fur") || {} };
  } catch (_) { return { mat: {}, fur: {} }; }
}
/**
 * @param {object} session  GET /headcover-studio/studio-session/<no> (name, logo, course, settings, designs[{spec, letter}])
 * @param {Array}  lines    [{letter, product, qty}] from the approval
 * @returns {Promise<{info: object, missing: string[]}>} info has the order form's presentation shape (studio + designs)
 */
export async function orderInfoFromSession(session, lines, designNo) {
  const S = await studio();
  const st = session.settings || {};
  const common = { club: session.name || "", logoMap: st.logoMap || [], logoDataUrl: session.logo || null, courseDataUrl: session.course || null };
  const maps = await inventoryMaps(S);
  const designs = [], missing = [];
  for (const [i, line] of lines.entries()) {
    const saved = (session.designs || []).filter((d) => String(d.letter || "") === String(line.letter));
    const exact = saved.find((d) => d.spec && d.spec.product === line.product) || saved[0];
    if (!exact) { missing.push(`${line.letter} ${line.product}`); continue; }
    const base = { spec: exact.spec, oneColor: !!st.oneColor, logoScale: exact.spec.logoScale || (st.logoSize ? st.logoSize / 100 : 1),
      furId: exact.spec.furId || st.furId || null };
    const recipe = await recipeForProduct(common, base, line.product, st);
    const spec = recipe && unpackSpec(recipe.spec, S.matById);
    if (!spec) { missing.push(`${line.letter} ${line.product}`); continue; }
    const fur = spec.kind === "towel" ? null : (recipe.furId && S.furs.find((f) => f.id === recipe.furId)) || S.furs.find((f) => f.name === "Light Grey") || S.furs[0] || null;
    const seen = new Set(), materials = [];
    fileMaterials(spec).forEach(({ category, colorName, name, part }) => materials.push({ category, colorName, name, part }));   // custom art: the leathers its file names
    if (spec.kind !== "towel" && !(spec.kind === "custom" && !(spec.custom && spec.custom.leatherSet))) spec.roles.forEach((r) => {
      const m = r.mat;
      if (!m || m.line === "Printed colour" || seen.has(m.id)) return;
      seen.add(m.id); materials.push({ category: m.line || "", colorName: m.name || "", name: m.inventoryName || maps.mat[m.id] || "", part: r.label });
    });
    const slug = slugOf(isFairwayBarrel(spec) ? "Barrel Fairway" : line.product);
    designs.push({
      page: i + 1, designId: `${designNo}-${line.letter}-${slug}`, designLetter: line.letter, idKind: "studio",
      productType: slug, product: line.product, designName: titleOf(spec), colorway: spec.cw || "",
      materials: materials.slice(0, 5),
      furColorName: fur ? (fur.inventoryName || maps.fur[fur.id] || `${fur.name} Fur`) : "",
      suggestedFilename: `${designNo}-${line.letter}-${slug}-flat.png`,
      studio: { ...recipe, furId: fur ? fur.id : null },
      flatPngDriveFileId: "", error: null,
    });
  }
  return { info: { designNumber: designNo, club: common.club, studio: common, designs, filename: "" }, missing };
}
