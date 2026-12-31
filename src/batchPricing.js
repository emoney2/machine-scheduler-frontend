/* Starting prices for a batch of orders: Justin's own numbers (Dec 31 2026), on top of the wholesale price guide. He can change any of them before
   the orders go in, and the price he uses for a customer is remembered on this computer. */
const PREMIUM = /^(distressed|heritage|metallic|weave) leather$/i;
const EXOTIC = /gator|^ostrich leather$/i;   // ostrich vinyl is a vinyl, not the leather
const VINYL = /vinyl/i;

/** @returns {{ key, label, price: number|null, check: string }}  check = why he should look at it ("" = straight off the list) */
export function guessPrice({ kind, name, product, lines = [], customShape = "" }) {
  const p = String(product || "");
  const flat = (key, label, price, check = "") => ({ key, label, price, check });
  if (/key ?fob/i.test(p)) return flat("key-fob", "Needlepoint key fob", 23);
  if (/needle ?point/i.test(p)) return flat("belt", "Needlepoint belt", 82);
  if (/towel/i.test(p)) return flat("towel", "Printed towel", 22);

  let base, label, check = "";
  const printed = kind === "painted" || kind === "stockcamo" || kind === "custom";
  const custom = kind === "custom";
  if (customShape === "addon" || customShape === "custom") {
    base = null; label = `Custom shape, ${p}`; check = "Custom shapes are $65 to $100. Enter the price.";
  } else if (/alignment/i.test(p)) {
    base = printed ? 50 : 48; label = printed ? "Alignment stick cover, printed" : "Alignment stick cover";
  } else if (/valuables/i.test(p)) { base = 53; label = "Valuables pouch"; }
  else if (/yardage|scorecard|range ?finder|zipper|wine/i.test(p)) { base = 65; label = p; }
  else {
    const simple = ["exotic", "solid", "logoscatter", "scatter"].includes(kind);
    const TABLE = {
      pinstripe: [51, "Pinstripe"], diagonal: [51, "Diagonal stripes"], pattern: [55, "Logo pattern"], monogram: [53, "Monogram"], camotext: [53, "Camo text"], flagtext: [53, "Flag text"],
      quilted: [55, "Quilted"], stripes: [53, "Stripes"], flag: [53, "Flag"], number: [53, "Old School"], colorblock: [53, "Color block"], patch: [53, "Circle patch"],
      perforated: [51, "Perforated"], riveted: [53, "Riveted plate"], zigzag: [55, "Zigzag logo"],
      camo: [55, "Camo"], painted: [55, "Landscape / clubhouse"],
    };
    if (simple && lines.length && lines.every((l) => VINYL.test(l))) { base = 46; label = "Vinyl, simple logo"; }
    else if (simple) { base = 50; label = /scatter/.test(kind) ? "Scattered logos" : "Leather, single logo"; }
    else if (TABLE[kind]) [base, label] = TABLE[kind];
    else if (kind === "stockcamo") { base = 51; label = name || "Printed camo"; }
    else if (custom) { base = 55; label = "Custom art";   }
    else { base = 55; label = name || "Other design"; check = "Not on the price list."; }
    label += " headcover";
  }
  if (customShape === "unknown") check = "Couldn't check for a custom shape. Those are $65 to $100.";
  // one leather up-charge per piece: the higher one
  const add = lines.some((l) => EXOTIC.test(l)) ? 5 : kind !== "flag" && lines.some((l) => PREMIUM.test(l)) ? 3 : 0;   // the stock flag's own red is a metallic: not an extra
  if (kind === "quilted" && add) {   // quilting only goes on the solid colours
    return { key: "quilted-textured", label: `${label}, textured leather`, price: null, check: "Quilted only comes in solid colors. Change the leather, or enter a price." };
  }
  if (add) label += add === 5 ? ", gator / ostrich (+$5)" : ", premium leather (+$3)";
  return { key: label.toLowerCase().replace(/[^a-z0-9+]+/g, "-"), label, price: base == null ? null : base + add, check };
}

const STORE = "jrco.batch_prices.v1";
const read = () => { try { return JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch (_) { return {}; } };
const who = (company) => String(company || "").trim().toLowerCase();
export const rememberedPrices = (company) => read()[who(company)] || {};
export function rememberPrices(company, prices) {
  if (!who(company)) return;
  const all = read();
  all[who(company)] = { ...(all[who(company)] || {}), ...prices };
  try { localStorage.setItem(STORE, JSON.stringify(all)); } catch (_) {}
}
