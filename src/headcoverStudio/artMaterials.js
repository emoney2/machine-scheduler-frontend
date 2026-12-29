/* Leather and fur names carried inside custom art files, so an order fills itself in.
   A PSD keeps them as (hidden) layer names, "JRCO_MATERIAL:Mini Africana|Cognac" and "JRCO_FUR_NAME:Black Fur"
   (the Ctrl+Alt+M tool writes them); a JPG / PNG keeps the same text in a comment, each one ended by ";".
   readArtTags(file) -> { materials: ["Mini Africana|Cognac"], fur: "Black Fur" | "" }
   matchArtMaterials(tags, swatches, invMap, rows) -> [{ category, colorName, name, hex, part }] */

const SCAN = 12 * 1024 * 1024;   // layer names sit at the start of the layer section, before the pixels
const latin = (b) => { let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return s; };

function collect(names) {
  const materials = [], out = { materials, fur: "" };
  for (const n of names) {
    const m = /^JRCO_MATERIAL:(.+)$/.exec(n), f = /^JRCO_FUR_NAME:(.+)$/.exec(n);
    if (m && m[1].trim() && !materials.includes(m[1].trim())) materials.push(m[1].trim());
    if (f && f[1].trim()) out.fur = f[1].trim();
  }
  return out;
}

export async function readArtTags(file) {
  try {
    const head = new DataView(await file.slice(0, 30).arrayBuffer());
    if (head.getUint32(0) !== 0x38425053) {   // JPG / PNG: a plain text comment
      const s = latin(new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer()));
      return collect(s.match(/JRCO_(?:MATERIAL|FUR_NAME):[\x20-\x7e]{1,80}?(?=;)/g) || []);
    }
    const u32 = async (at) => new DataView(await file.slice(at, at + 4).arrayBuffer()).getUint32(0);
    const o2 = 30 + head.getUint32(26), o3 = o2 + 4 + (await u32(o2));   // the layer section
    const big = head.getUint16(4) === 2, len = big ? SCAN : await u32(o3);
    const bytes = new Uint8Array(await file.slice(o3, o3 + Math.min(len + 4, SCAN)).arrayBuffer()), v = new DataView(bytes.buffer), s = latin(bytes);
    const full = [], short = [];
    for (let i = s.indexOf("8BIMluni"); i >= 0; i = s.indexOf("8BIMluni", i + 8)) {   // the full layer names
      if (i + 16 > bytes.length) break;
      const n = v.getUint32(i + 12); if (n > 255 || i + 16 + n * 2 > bytes.length) continue;
      let t = ""; for (let k = 0; k < n; k++) t += String.fromCharCode(v.getUint16(i + 16 + k * 2));
      t = t.replace(/\0+$/, ""); if (t.startsWith("JRCO_")) full.push(t);
    }
    for (let i = s.indexOf("JRCO_"); i > 0; i = s.indexOf("JRCO_", i + 5)) short.push(s.substr(i, bytes[i - 1]));   // older files: the short names
    return collect(full.length ? full : short);
  } catch (e) { return { materials: [], fur: "" }; }
}

const words = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// "Cognac" finds the inventory's "Congnac": one letter added, dropped or changed, in words long enough to be sure
function near(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const x = a.length >= b.length ? a : b, y = x === a ? b : a;
  return x.slice(i + 1) === y.slice(x.length === y.length ? i + 1 : i);
}
const covers = (need, have) => need.every((w) => have.some((h) => near(w, h)));
const best = (list, need, nameOf) => list.filter((x) => covers(need, words(nameOf(x))))
  .sort((a, b) => words(nameOf(a)).length - words(nameOf(b)).length)[0] || null;   // fewest extra words = closest name

export function matchArtMaterials(tags, swatches, invMap, rows) {
  const inv = (rows || []).map((r) => (typeof r === "string" ? r : r && r.name)).filter(Boolean);
  const out = [];
  for (const t of (tags && tags.materials) || []) {
    const [line, color] = t.includes("|") ? t.split("|").map((x) => x.trim()) : ["", t], need = words(`${line} ${color}`);
    if (!need.length) continue;
    const sw = swatches.find((m) => m.name.toLowerCase() === color.toLowerCase() && m.line.toLowerCase() === line.toLowerCase())   // our own names
      || best(swatches.filter((m) => invMap && invMap[m.id]), need, (m) => invMap[m.id]);   // the supplier's names, as in the inventory
    const hit = sw ? { category: sw.line, colorName: sw.name, name: (invMap && invMap[sw.id]) || "", hex: sw.hex }
      : { category: line, colorName: color, name: best(inv, need, (n) => n) || "" };
    if (!out.some((o) => o.category === hit.category && o.colorName === hit.colorName)) out.push({ ...hit, part: "Leather" });
  }
  return out.slice(0, 5);
}

/** The fur a file asks for. Light Grey is what every blank template says, so that one leaves the session's fur alone. */
export function matchArtFur(tags, furs, furStock) {
  const n = words((tags && tags.fur) || "").filter((w) => w !== "fur").join(" ");
  if (!n || n === "light grey" || n === "light gray") return null;
  const plain = (s) => words(s).filter((w) => w !== "fur").join(" ");
  return furs.find((f) => plain(f.name) === n || plain(f.inventoryName || (furStock && furStock[f.id])) === n) || null;
}

/** The leathers named for a custom design: the one picked in Edit wins, then the ones its file carries. */
export const fileMaterials = (spec) => (spec && spec.kind === "custom" && spec.custom && !spec.custom.leatherSet && spec.custom.mats) || [];
