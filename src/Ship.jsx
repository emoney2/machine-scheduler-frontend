import React, { useState, useEffect, useRef, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useNavigate } from "react-router-dom";
import { postShipQboClientLog } from "./shipQboClientLog";
import { appendShipmentHistory, postShipmentHistoryToServer } from "./shipmentHistoryStorage";
import {
  buildCreatedInvoiceOpenHref,
  buildQboInvoiceOpenUrl,
  parseTxnRealmFromInvoiceUrl,
} from "./qboInvoiceOpenUrl";
import { getBackendOrigin } from "./apiRoot";

function recordShipmentHistoryEntry(shipData, orderIds, jobs, companyHint) {
  const tracking = shipData?.tracking_numbers;
  if (!Array.isArray(tracking) || tracking.length === 0) return;
  const ids = (orderIds || []).map(String);
  let company = (companyHint != null ? String(companyHint) : "").trim();
  if (!company && jobs && jobs.length) {
    const first = jobs.find((j) => ids.includes(String(j.orderId)));
    const c =
      first &&
      (first["Company Name"] || first.companyName || first.company);
    company = (c != null ? String(c) : "").trim();
  }
  const shippedAt = new Date().toISOString();
  const payload = {
    shippedAt,
    company: company || "—",
    trackingNumbers: tracking,
    orderIds: ids,
    labelUrls: Array.isArray(shipData?.labels) ? shipData.labels : [],
  };
  appendShipmentHistory(payload);
  postShipmentHistoryToServer(getBackendOrigin(), [payload]).catch((err) => {
    console.warn("Could not save shipment history on server:", err);
  });
}

/** Parse Quantity / Shipped cell values from the production sheet. */
function parseQtyNumber(raw, fallback = 0) {
  if (raw == null || raw === "") return fallback;
  if (raw === true) return 1;
  if (raw === false) return 0;
  const n = Number(raw);
  if (Number.isFinite(n)) return Math.max(0, n);
  const s = String(raw).trim().toUpperCase();
  if (["YES", "Y", "TRUE", "DONE", "SHIPPED"].includes(s)) return 1;
  return fallback;
}

/** Units still to ship for a job row (Quantity − Shipped). */
function remainingToShip(job) {
  if (!job) return 0;
  if (job.remainingToShip != null && job.remainingToShip !== "") {
    const r = Number(job.remainingToShip);
    if (Number.isFinite(r)) return Math.max(0, r);
  }
  const qty = parseQtyNumber(job.Quantity ?? job.quantity, 0);
  const shipped = parseQtyNumber(job.Shipped ?? job.shipped, 0);
  return Math.max(0, qty - shipped);
}

/** Keep open / partially shipped jobs on the Ship tab. */
function isOpenForShip(job) {
  const left = remainingToShip(job);
  if (left > 0) return true;
  // No shipped progress yet and Stage not complete → still open
  const shipped = parseQtyNumber(job?.Shipped ?? job?.shipped, 0);
  if (shipped > 0) return false;
  const stage = String(job?.["Stage"] ?? job?.stage ?? "").trim().toUpperCase();
  const status = String(job?.["Status"] ?? job?.status ?? "").trim().toUpperCase();
  return stage !== "COMPLETE" && stage !== "COMPLETED" && status !== "COMPLETE" && status !== "COMPLETED";
}

function normalizePoHeaderKey(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, "");
}

function readJobPoNumber(job = {}) {
  if (!job || typeof job !== "object") return "";
  const keys = [
    "PO #",
    "PO#",
    "P.O. #",
    "PO Number",
    "Customer PO",
    "Customer PO #",
    "Purchase Order",
    "poNumber",
    "PO",
  ];
  const wanted = new Set(keys.map(normalizePoHeaderKey));
  for (const [key, val] of Object.entries(job)) {
    if (!wanted.has(normalizePoHeaderKey(key))) continue;
    if (val != null && String(val).trim()) return String(val).trim();
  }
  return "";
}

function poNumbersFromJobs(jobList = []) {
  const seen = [];
  for (const job of jobList) {
    const po = readJobPoNumber(job);
    if (po && !seen.includes(po)) seen.push(po);
  }
  return seen.join(", ");
}

/** Shopify retail rows (sheet + Company Name). */
function getShopifyOrderId(job) {
  const v = job?.["Shopify Order ID"] ?? job?.["Shopify ID"];
  return String(v ?? "").trim();
}

/** "#1234 12/17/2026" when the job was invoiced early (Production Orders "Invoiced Early"). */
function invoicedEarlyLabel(job) {
  return String((job && job["Invoiced Early"]) || "").trim();
}

function isShopifyJob(job) {
  if (!job) return false;
  if (getShopifyOrderId(job)) return true;
  return /^shopify$/i.test(String(job["Company Name"] ?? "").trim());
}

/** Distinct numeric Shopify order IDs among selected production rows. */
function getShopifyIdsForSelection(selectedIds, jobsList) {
  const seen = new Set();
  for (const id of selectedIds || []) {
    const j = jobsList.find((x) => String(x.orderId) === String(id));
    if (j && isShopifyJob(j)) {
      const sid = getShopifyOrderId(j);
      if (sid) seen.add(sid);
    }
  }
  return [...seen];
}

function summarizeInvoiceForLog(inv) {
  if (!inv || typeof inv !== "string") return { hasInvoiceInPayload: false };
  const t = inv.trim();
  if (!t) return { hasInvoiceInPayload: false };
  try {
    const u = new URL(t);
    return {
      hasInvoiceInPayload: true,
      invoiceHost: u.hostname,
      invoiceTxnId: u.searchParams.get("txnId") || "",
      invoiceCompanyId:
        u.searchParams.get("companyId") ||
        u.searchParams.get("deeplinkcompanyid") ||
        "",
    };
  } catch {
    return { hasInvoiceInPayload: true, invoiceUrlPrefix: t.slice(0, 200) };
  }
}

/** Must match backend QBO env so Open Invoice uses app vs sandbox host (wrong host → blank / new invoice). */
function inferQboInvoiceEnv(shipData, invoiceUrl) {
  const v = String(shipData?.qbo_invoice_env ?? "").trim().toLowerCase();
  if (v === "sandbox" || v === "production") return v;
  const u = String(invoiceUrl || "").toLowerCase();
  if (u.includes("sandbox")) return "sandbox";
  return "production";
}

// Map our logical box names to their actual dimensions
const BOX_DIMENSIONS = {
  Small:  "10×10×10",
  Medium: "15×15×15",
  Large:  "20×20×20"
};

/** Preset boxes for Ship wizard (dims inches, weight lbs). Cube actuals are
 * light — UPS still bills max(actual, DIM = L×W×H÷139), shown on the tiles. */
const SHIP_BOX_PRESETS = [
  { id: "9x7x4", label: "9×7×4 (2 lbs)", L: 9, W: 7, H: 4, weight: 2 },
  { id: "14x9x3", label: "14×9×3 (3 lbs)", L: 14, W: 9, H: 3, weight: 3 },
  { id: "10x10x10", label: "10×10×10 (3 lbs)", L: 10, W: 10, H: 10, weight: 3 },
  { id: "13x13x13", label: "13×13×13 (4 lbs)", L: 13, W: 13, H: 13, weight: 4 },
  { id: "15x15x15", label: "15×15×15 (6 lbs)", L: 15, W: 15, H: 15, weight: 6 },
  { id: "20x20x20", label: "20×20×20 (8 lbs)", L: 20, W: 20, H: 20, weight: 8 },
];

/** Public-folder logos for ship actions (CRA/Vite: files in public/ship-icons/). */
const _pub = (typeof process !== "undefined" && process.env && process.env.PUBLIC_URL
  ? String(process.env.PUBLIC_URL).replace(/\/$/, "")
  : "") || "";
const SHIP_ICON_SHIP_ONLY = `${_pub}/ship-icons/ship-ups-only.png`;
const SHIP_ICON_SHIP_AND_BILL = `${_pub}/ship-icons/ship-and-bill.png`;
const SHIP_ICON_BILL_ONLY = `${_pub}/ship-icons/bill-only-qb.png`;

const US_STATE_NAME_TO_ABBR = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS",
  missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI",
  wyoming: "WY", "district of columbia": "DC", "washington dc": "DC", dc: "DC",
};

/** First-3 ZIP digits → state. Used to catch AK/AR and similar mix-ups. */
const ZIP3_STATE_RANGES = [
  [5, 5, "NY"], [6, 9, "PR"], [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"],
  [39, 49, "ME"], [50, 54, "VT"], [55, 55, "MA"], [56, 59, "VT"], [60, 69, "CT"],
  [70, 89, "NJ"], [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"],
  [200, 200, "DC"], [201, 201, "VA"], [202, 205, "DC"], [206, 219, "MD"],
  [220, 246, "VA"], [247, 268, "WV"], [270, 289, "NC"], [290, 299, "SC"],
  [300, 319, "GA"], [320, 349, "FL"], [350, 352, "AL"], [354, 369, "AL"],
  [370, 385, "TN"], [386, 397, "MS"], [398, 399, "GA"], [400, 427, "KY"],
  [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"],
  [530, 549, "WI"], [550, 567, "MN"], [570, 577, "SD"], [580, 588, "ND"],
  [590, 599, "MT"], [600, 629, "IL"], [630, 658, "MO"], [660, 679, "KS"],
  [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"], [730, 749, "OK"],
  [750, 799, "TX"], [800, 816, "CO"], [820, 831, "WY"], [832, 838, "ID"],
  [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"], [885, 885, "TX"],
  [889, 898, "NV"], [900, 961, "CA"], [967, 968, "HI"], [970, 979, "OR"],
  [980, 994, "WA"], [995, 999, "AK"],
];

function toZip5(v = "") {
  if (v == null || v === "") return "";
  if (typeof v === "number" && Number.isFinite(v)) {
    const digits = String(Math.trunc(v));
    if (digits.length >= 5) return digits.slice(0, 5);
  }
  const m = String(v).match(/(\d{5})/);
  return m ? m[1] : "";
}

function toStateAbbr(v = "") {
  const s = String(v || "").trim();
  if (!s) return "";
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  const key = s.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ");
  return US_STATE_NAME_TO_ABBR[key] || "";
}

function stateFromZip5(zip) {
  const z = toZip5(zip);
  if (z.length < 3) return "";
  const n = parseInt(z.slice(0, 3), 10);
  if (!Number.isFinite(n)) return "";
  for (const [a, b, st] of ZIP3_STATE_RANGES) {
    if (n >= a && n <= b) return st;
  }
  return "";
}

/** If ZIP and state disagree (e.g. 72135 + AK), trust the ZIP. */
function reconcileStateWithZip(state, zip) {
  const zip5 = toZip5(zip);
  const fromZip = stateFromZip5(zip5);
  const abbr = toStateAbbr(state);
  if (fromZip && abbr && fromZip !== abbr) return { state: fromZip, zip: zip5, corrected: true };
  return { state: abbr || fromZip || "", zip: zip5, corrected: false };
}

function initialBoxCounts() {
  const o = {};
  SHIP_BOX_PRESETS.forEach((p) => {
    o[p.id] = 0;
  });
  return o;
}

function initialBoxWeights() {
  const o = {};
  SHIP_BOX_PRESETS.forEach((p) => {
    o[p.id] = p.weight;
  });
  return o;
}

function presetWeight(id, weights) {
  const preset = SHIP_BOX_PRESETS.find((p) => p.id === id);
  const raw = weights && weights[id] != null ? weights[id] : preset?.weight;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : (preset?.weight || 1);
}

function expandPackagesFromCounts(counts, weights) {
  const out = [];
  SHIP_BOX_PRESETS.forEach((p) => {
    const n = Math.max(0, Math.floor(Number(counts[p.id]) || 0));
    const w = presetWeight(p.id, weights);
    for (let i = 0; i < n; i++) {
      out.push({ L: p.L, W: p.W, H: p.H, weight: w });
    }
  });
  return out;
}

function boxesSummaryFromCounts(counts, weights) {
  return SHIP_BOX_PRESETS.filter((p) => (counts[p.id] || 0) > 0).map((p) => ({
    label: p.label,
    qty: counts[p.id] || 0,
    L: p.L,
    W: p.W,
    H: p.H,
    weight: presetWeight(p.id, weights),
  }));
}

/** UPS daily-pickup DIM divisor. Billed weight is max(actual, this). */
function upsDimWeightLb(L, W, H) {
  const d = orderUpsBoxDims(L, W, H);
  const raw = (d.L * d.W * d.H) / 139;
  return Math.max(1, Math.ceil(raw - 1e-9));
}

function upsBilledWeightLb(L, W, H, weight) {
  const actual = Number(weight);
  const dim = upsDimWeightLb(L, W, H);
  return Math.max(Number.isFinite(actual) && actual > 0 ? actual : 1, dim);
}

/** UPS wants Length = longest side, whole inches. */
function orderUpsBoxDims(L, W, H) {
  const sides = [L, W, H]
    .map((n) => {
      const v = Number(n);
      if (!Number.isFinite(v) || v <= 0) return 1;
      return Math.max(1, Math.min(108, Math.ceil(v - 1e-9)));
    })
    .sort((a, b) => b - a);
  return { L: sides[0], W: sides[1], H: sides[2] };
}

function upsSmallPackageLimitNotes(L, W, H, weight) {
  const girth = 2 * W + 2 * H;
  const notes = [];
  if (L > 108) notes.push("longest side over 108 in");
  if (L + girth > 165) notes.push("length + girth over 165 in");
  if (Number(weight) > 150) notes.push("weight over 150 lb");
  return notes;
}

function buildShipmentPackages(counts, customBoxes, weights) {
  const fromPresets = expandPackagesFromCounts(counts, weights);
  const fromCustom = (customBoxes || []).map((c) => {
    const d = orderUpsBoxDims(c.L, c.W, c.H);
    return { L: d.L, W: d.W, H: d.H, weight: c.weight };
  });
  return [...fromPresets, ...fromCustom];
}

function buildBoxesSummary(counts, customBoxes, weights) {
  const presetPart = boxesSummaryFromCounts(counts, weights);
  const customPart = (customBoxes || []).map((c) => ({
    label: `${c.L}×${c.W}×${c.H} (${c.weight} lb) custom`,
    qty: 1,
    L: c.L,
    W: c.W,
    H: c.H,
    weight: c.weight,
    customId: c.id,
  }));
  return [...presetPart, ...customPart];
}

function summaryForShipmentApi(rows) {
  return (rows || []).map(({ customId, ...rest }) => rest);
}

function hasAnyBoxesSelected(counts, customBoxes) {
  const presetAny = SHIP_BOX_PRESETS.some((p) => (counts[p.id] || 0) > 0);
  return presetAny || (customBoxes && customBoxes.length > 0);
}

/** Normalize product name for packing history (strip Front/Full/Back). */
function normalizePackProductName(name, design = "") {
  const raw = String(name || "").replace(/[\s\u00a0]+/g, " ").trim();
  if (!raw) return "";
  if (/\bback\b/i.test(raw)) return "";
  let result = raw.replace(/ Full/g, "").replace(/ Front/g, "").replace(/ Back/g, "").trim();
  for (const suffix of ["Front", "Full", "Back"]) {
    if (result.length > suffix.length && result.toLowerCase().endsWith(suffix.toLowerCase())) {
      result = result.slice(0, -suffix.length).trim();
      break;
    }
  }
  const parts = raw.split(/[\s\-_/]+/).filter(Boolean);
  while (parts.length > 1 && ["front", "full", "back"].includes(parts[parts.length - 1].toLowerCase())) {
    parts.pop();
  }
  const splitResult = parts.join(" ").trim();
  for (const candidate of [result, splitResult]) {
    const c = String(candidate || "").trim();
    if (!c) continue;
    if (c.toLowerCase() === "drive" && (/driver/i.test(raw) || /driver/i.test(design || ""))) {
      return "Driver";
    }
    return c;
  }
  return raw;
}

/** Pieces going out in this shipment (excludes embroidery backs). */
function buildShipmentPieces(selectedJobs) {
  const out = [];
  for (const j of selectedJobs || []) {
    const product = String(j.Product || j.product || "").trim();
    const design = String(j.Design || j.design || "").trim();
    const norm = normalizePackProductName(product, design);
    if (!norm) continue;
    const qty = Math.max(0, Math.floor(Number(j.shipQty ?? j.ShippedQty) || 0));
    if (qty <= 0) continue;
    out.push({
      order_id: String(j.orderId || "").trim(),
      product,
      product_norm: norm,
      design,
      qty,
    });
  }
  return out;
}

function formatSuggestionSummary(suggestion) {
  if (!suggestion) return "";
  const parts = [];
  const counts = suggestion.box_counts || {};
  SHIP_BOX_PRESETS.forEach((p) => {
    const n = Math.floor(Number(counts[p.id]) || 0);
    if (n > 0) parts.push(`${n}× ${p.L}×${p.W}×${p.H}`);
  });
  (suggestion.custom_boxes || []).forEach((c) => {
    parts.push(`1× ${c.L}×${c.W}×${c.H} custom`);
  });
  return parts.join(", ") || "—";
}

function formatPackPlan(suggestion) {
  const plan = suggestion?.pack_plan;
  if (!Array.isArray(plan) || plan.length === 0) return "";
  return plan
    .map((box, i) => {
      const size = `${box.L}×${box.W}×${box.H}`;
      const pieces = (box.pieces || [])
        .map((p) => `${p.qty}× ${p.product_norm}`)
        .join(", ");
      return `Box ${i + 1} (${size}): ${pieces || "—"}`;
    })
    .join(" · ");
}

function parseUpsRateNumber(rate) {
  if (rate == null || rate === "N/A") return 0;
  if (typeof rate === "number" && Number.isFinite(rate)) return rate;
  const s = String(rate).replace(/[$,]/g, "").trim();
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Matches the chosen UPS rate tile — sent to QBO as Ship Via / shipping line description.
 * Uses the same wording the user sees on the tile (e.g. Ground → "UPS - Ground"), not a separate API mapping.
 */
function upsShippingMethodLabelForInvoice(opt) {
  if (!opt || typeof opt !== "object") return "UPS - Ground";
  const fromTile = String(opt.method || "").trim();
  const fromApi = String(
    opt.description || opt.serviceName || opt.service || opt.name || ""
  ).trim();
  let part = fromTile || fromApi;
  if (!part) return "UPS - Ground";
  // Avoid "UPS - UPS Ground": strip a leading UPS prefix from the tier text.
  part = part
    .replace(/^\s*ups\s*[-–—]?\s*/i, "")
    .replace(/^\s*ups\s+/i, "")
    .trim();
  if (!part) return "UPS - Ground";
  if (/^ups\s*[-–—]/i.test(part)) {
    return part.replace(/\s+/g, " ").trim().slice(0, 80);
  }
  return `UPS - ${part.replace(/\s+/g, " ").trim()}`.slice(0, 80);
}

const SKIP_UPS = false;

// Replace your existing parseDateFromString + formatDateMMDD with this:

// Convert Google/Excel serial date numbers to a JS Date (treat as days since 1899-12-30)
function fromSheetSerial(n) {
  if (typeof n !== "number" || !isFinite(n)) return null;
  const msPerDay = 24 * 60 * 60 * 1000;
  // Excel/Sheets serial day 1 is 1899-12-31; but Google Sheets aligns with 1899-12-30 for JS calc
  const base = Date.UTC(1899, 11, 30);
  return new Date(base + n * msPerDay);
}

// Robust parse: accepts number (serial), Date, or string "MM/DD", "YYYY-MM-DD", etc.
function parseDateFromString(val) {
  if (!val && val !== 0) return null;

  if (val instanceof Date) return isNaN(val) ? null : val;
  if (typeof val === "number") return fromSheetSerial(val);

  const s = String(val).trim();
  if (!s) return null;

  const parts = s.includes("-") ? s.split("-")
              : s.includes("/") ? s.split("/")
              : [];

  if (parts.length === 2) {
    // M/D or MM/DD (assume current year)
    const [mm, dd] = parts.map(x => parseInt(x, 10));
    if (!mm || !dd) return null;
    const now = new Date();
    return new Date(now.getFullYear(), mm - 1, dd);
  }

  if (parts.length === 3) {
    // YYYY-MM-DD or MM-DD-YYYY or MM/DD/YYYY
    let [a, b, c] = parts;
    if (s.includes("-")) {
      // Could be YYYY-MM-DD or MM-DD-YYYY
      if (a.length === 4) {
        const year = parseInt(a, 10), month = parseInt(b, 10), day = parseInt(c, 10);
        if (!year || !month || !day) return null;
        return new Date(`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`);
      } else if (c.length === 4) {
        const year = parseInt(c, 10), month = parseInt(a, 10), day = parseInt(b, 10);
        if (!year || !month || !day) return null;
        return new Date(`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`);
      }
    } else {
      // MM/DD/YYYY
      const month = parseInt(a, 10), day = parseInt(b, 10), year = parseInt(c, 10);
      if (!year || !month || !day) return null;
      return new Date(`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`);
    }
  }

  // Fallback: let JS try
  const d = new Date(s);
  return isNaN(d) ? null : d;
}

function formatDateMMDD(val) {
  const d = parseDateFromString(val);
  if (!d) return "";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}


function getButtonColor(deliveryDateStr, selectedJobs, allJobs) {
  if (!deliveryDateStr || selectedJobs.length === 0) return "#ccc";

  const deliveryDate = new Date(deliveryDateStr);

  const dueDates = selectedJobs
    .map(id => allJobs.find(j => j.orderId.toString() === id)?.due)
    .filter(Boolean)
    .map(dateStr => new Date(dateStr));

  if (dueDates.length === 0) return "#ccc";

  const earliestDueDate = new Date(Math.min(...dueDates));

  if (deliveryDate < earliestDueDate) return "#c2f0c2"; // green
  if (
    deliveryDate.getFullYear() === earliestDueDate.getFullYear() &&
    deliveryDate.getMonth() === earliestDueDate.getMonth() &&
    deliveryDate.getDate() === earliestDueDate.getDate()
  ) {
    return "#fff5ba"; // yellow
  }
  return "#f5c2c2"; // red
}

// Parses delivery date text like "Fri 06/21" into a JS Date object
function parseDeliveryDate(text) {
  const match = text.match(/(\d{2})\/(\d{2})/);
  if (!match) return null;
  const [, mm, dd] = match;
  const now = new Date();
  return new Date(now.getFullYear(), parseInt(mm) - 1, parseInt(dd));
}

function getEarliestDueDate(selected, jobs) {
  const selectedJobs = jobs.filter(j => selected.includes(j.orderId.toString()));
  const dueDates = selectedJobs
    .map((j) => parseDateFromString(j["Due Date"] ?? j.due ?? j.Due))
    .filter((d) => d && !isNaN(d.getTime()));
  return dueDates.length > 0 ? new Date(Math.min(...dueDates.map((d) => d.getTime()))) : null;
}

/** Sheet column "Hard Date/Soft Date" → short label for UI. */
function formatHardSoftType(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const lower = s.toLowerCase();
  if (lower.includes("hard")) return "Hard date";
  if (lower.includes("soft")) return "Soft date";
  return s;
}

/** One label when all selected rows agree; otherwise a mixed hint. */
function hardSoftSummaryForSelection(selected, jobs) {
  const selectedJobs = jobs.filter((j) => selected.includes(j.orderId.toString()));
  const vals = [
    ...new Set(
      selectedJobs
        .map((j) => String(j["Hard Date/Soft Date"] ?? j["Hard/Soft"] ?? "").trim())
        .filter(Boolean)
    ),
  ];
  if (vals.length === 0) return null;
  const labels = [...new Set(vals.map(formatHardSoftType).filter(Boolean))];
  if (labels.length === 1) return labels[0];
  return "Mixed (Hard/Soft)";
}

/** UPS returns "N business days" — parse N for ETA. */
function parseBusinessDaysFromDelivery(deliveryStr) {
  if (deliveryStr == null || deliveryStr === "") return null;
  const m = String(deliveryStr).match(/(\d+)\s*business\s*day/i);
  if (m) return Math.max(0, parseInt(m[1], 10));
  const m2 = String(deliveryStr).match(/^(\d+)\s*$/);
  if (m2) return Math.max(0, parseInt(m2[1], 10));
  return null;
}

function addBusinessDays(fromDate, businessDays) {
  const n = Math.max(0, parseInt(businessDays, 10) || 0);
  const d = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  let added = 0;
  while (added < n) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) added++;
  }
  return d;
}

/** Parse UPS ScheduledDeliveryDate (YYYY-MM-DD or YYYYMMDD). */
function parseUpsScheduledDate(val) {
  if (val == null || val === "") return null;
  const str = String(val).trim();
  if (/^\d{8}$/.test(str)) {
    const y = str.slice(0, 4);
    const m = str.slice(4, 6);
    const d = str.slice(6, 8);
    const dt = new Date(`${y}-${m}-${d}T12:00:00`);
    return isNaN(dt.getTime()) ? null : dt;
  }
  return parseDateFromString(str);
}

/** Estimated delivery: prefer UPS calendar date, else today + business_days. */
function estimatedDeliveryDate(opt) {
  if (!opt || opt.method === "Manual Shipping") return null;
  const sched = parseUpsScheduledDate(opt.scheduled_delivery_date);
  if (sched) return sched;
  const n =
    typeof opt.business_days === "number" && Number.isFinite(opt.business_days)
      ? Math.max(0, Math.floor(opt.business_days))
      : parseBusinessDaysFromDelivery(opt?.delivery);
  if (n == null) return null;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return addBusinessDays(start, n);
}

function formatArrivalLabel(d) {
  if (!d || isNaN(d.getTime())) return "";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return `${days[d.getDay()]} ${formatDateMMDD(d)}`;
}

/** Compare calendar dates only: -1 a before b, 0 same, 1 a after b. */
function calendarDateCompare(a, b) {
  if (!a || !b || isNaN(a.getTime()) || isNaN(b.getTime())) return 0;
  const da = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
  const db = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
  if (da < db) return -1;
  if (da > db) return 1;
  return 0;
}

/** Due vs today — same green / yellow / red palette as rate tiles / Overview-style urgency. */
function queueCardDueStyle(dueVal) {
  const due = parseDateFromString(dueVal);
  if (!due) {
    return {
      background: "rgba(249, 250, 251, 0.95)",
      border: "1px solid #e5e7eb",
    };
  }
  const today = new Date();
  const c = calendarDateCompare(due, today);
  if (c < 0) {
    return {
      background: "rgba(231, 76, 60, 0.18)",
      border: "2px solid #e74c3c",
    };
  }
  if (c === 0) {
    return {
      background: "rgba(243, 156, 18, 0.2)",
      border: "2px solid #f39c12",
    };
  }
  return {
    background: "rgba(46, 204, 113, 0.12)",
    border: "2px solid #2ecc71",
  };
}

/**
 * Same tint + border as Overview upcoming jobs (cardUrgencyFromRing / ringColorByShipDate).
 * Logic here is delivery vs due — colors only match Overview palette.
 */
function rateTileDueStyle(estimatedArrival, earliestDue) {
  if (!estimatedArrival || !earliestDue) {
    return {
      background: "rgba(249, 250, 251, 0.95)",
      border: "1px solid #e5e7eb",
    };
  }
  const c = calendarDateCompare(estimatedArrival, earliestDue);
  if (c < 0) {
    return {
      background: "rgba(46, 204, 113, 0.16)",
      border: "2px solid #2ecc71",
    };
  }
  if (c === 0) {
    return {
      background: "rgba(243, 156, 18, 0.2)",
      border: "2px solid #f39c12",
    };
  }
  return {
    background: "rgba(231, 76, 60, 0.22)",
    border: "2px solid #e74c3c",
  };
}

function LoginModal({ open, onClose, onLogin }) {
  if (!open) return null;
  const backdropStyle = {
    position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)",
    display: "flex", alignItems: "flex-start", justifyContent: "center", zIndex: 9999
  };
  const cardStyle = {
    background: "#fff", borderRadius: 12, padding: 20, width: 360, boxShadow: "0 10px 30px rgba(0,0,0,0.2)"
  };
  const rowStyle = { display: "flex", gap: 12, justifyContent: "flex-end", marginTop: 16 };
  return (
    <div style={backdropStyle} className="ms-dialog-overlay" role="dialog" aria-modal="true">
      <div style={cardStyle}>
        <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Session expired</div>
        <div>Please log in to continue processing shipments.</div>
        <div style={rowStyle}>
          <button onClick={onClose}>Cancel</button>
          <button onClick={onLogin}>Log in</button>
        </div>
      </div>
    </div>
  );
}

export default function Ship() {
  // Helpers must live inside the component (hooks rule)
  const openedOnceRef = useRef(false);

  /** Kept in sync: invoice id + realm (pair), plus ?qi=&qr=&qe= for refresh-safe Open Invoice. */
  function persistShipmentCompleteQbo(invoiceUrl, qboInvoiceId, qboRealmId, qboInvoiceEnv) {
    const inv = String(invoiceUrl || "").trim();
    let id = String(qboInvoiceId || "").trim();
    let re = String(qboRealmId || "").trim();
    if (!id || !re) {
      const parsed = parseTxnRealmFromInvoiceUrl(inv);
      if (!id) id = String(parsed.txnId || "").trim();
      if (!re) re = String(parsed.realmId || "").trim();
    }
    const qe =
      String(qboInvoiceEnv || "").trim().toLowerCase() === "sandbox"
        ? "sandbox"
        : "production";
    try {
      sessionStorage.setItem("jrco_lastInvoiceUrl", inv || "");
      sessionStorage.setItem("jrco_lastQboInvoiceId", id || "");
      sessionStorage.setItem("jrco_lastQboRealmId", re || "");
      const canon = buildQboInvoiceOpenUrl(id, re, qe, inv);
      if (canon) {
        sessionStorage.setItem("jrco_lastInvoiceDeeplink", canon);
      } else {
        sessionStorage.removeItem("jrco_lastInvoiceDeeplink");
      }
      if (id && re) {
        sessionStorage.setItem(
          "jrco_lastShipmentQbo",
          JSON.stringify({
            qbo_invoice_id: id,
            qbo_realm_id: re,
            qbo_invoice_env: qe,
            invoiceUrl: inv,
            canonicalInvoiceUrl: canon || inv,
            t: Date.now(),
          })
        );
      } else {
        sessionStorage.removeItem("jrco_lastShipmentQbo");
      }
    } catch {
      /* ignore */
    }
    const qs = new URLSearchParams();
    if (id) qs.set("qi", id);
    if (re) qs.set("qr", re);
    if (id && re) qs.set("qe", qe);
    return qs.toString() ? `?${qs.toString()}` : "";
  }

  function isHttpUrl(u) {
    return typeof u === "string" && /^https?:\/\//i.test(u);
  }

  function openResultsWindows(data) {
    if (openedOnceRef.current) {
      console.log("Suppressing duplicate popups for this shipment run");
      return;
    }
    openedOnceRef.current = true;

    const labels = Array.isArray(data?.labels) ? data.labels : [];
    const slips  = Array.isArray(data?.slips)  ? data.slips  : [];
    const labelRaw = Array.isArray(data?.labels_api_raw) ? data.labels_api_raw : [];
    const openLabels = data?.open_label_windows !== false;
    const openSlips = data?.open_slip_windows === true;
    const rawInvoiceUrl =
      typeof data?.invoice === "string" ? data.invoice.trim() : "";
    let invoiceId = String(data?.qbo_invoice_id ?? "").trim();
    let realmId = String(data?.qbo_realm_id ?? "").trim();
    if (!invoiceId && rawInvoiceUrl) {
      const parsed = parseTxnRealmFromInvoiceUrl(rawInvoiceUrl);
      if (!invoiceId) invoiceId = parsed.txnId;
      if (!realmId) realmId = parsed.realmId;
    }
    const invoiceUrl = buildCreatedInvoiceOpenHref(invoiceId, getBackendOrigin());

    const labelHttp = labels.filter(isHttpUrl);
    if (labelRaw.length) {
      console.info(
        "[UPS] Pre-trim (API raw) label PDF/PNG — open in browser to see exactly what UPS returned before crop:",
        labelRaw
      );
    }
    const slipHttp = slips.filter(isHttpUrl);
    postShipQboClientLog([
      {
        message: "openResultsWindows",
        openLabels,
        openSlips,
        invoiceUrl,
        labelUrls: labelHttp,
        slipUrls: slipHttp,
        labels_copied_to_folder: data?.labels_copied_to_folder,
      },
    ]);

    // Labels (skip when backend copied to Label Printer folder)
    if (openLabels) {
      labels.forEach((u) => {
        if (isHttpUrl(u)) {
          const w = window.open(u, "_blank", "noopener,noreferrer");
          if (w) w.blur();
        }
      });
    }

    // Slips: backend prints directly, so popup only when explicitly requested.
    if (openSlips) {
      slips.forEach((u) => {
        if (isHttpUrl(u)) {
          const w = window.open(u, "_blank", "noopener,noreferrer");
          if (w) w.blur();
        }
      });
    }

    // Open the exact QuickBooks invoice created by this shipment.
    if (invoiceUrl) {
      const w = window.open(invoiceUrl, "_blank", "noopener,noreferrer");
      if (w) w.blur();
    }
  }

  // NEW: Force QuickBooks auth (popup if needed), then continue
  async function ensureQboAuth() {
    try {
      const API_BASE = getBackendOrigin();

      // Pre-open a placeholder popup synchronously (reduces popup blockers)
      // This function MUST be called from a direct user gesture (e.g., button click).
      const w = 720, h = 720;
      const y = window.top.outerHeight / 2 + window.top.screenY - (h / 2);
      const x = window.top.outerWidth / 2 + window.top.screenX - (w / 2);
      let popup = window.open(
        "about:blank",
        "qbo_oauth",
        `toolbar=no,location=no,status=no,menubar=no,scrollbars=yes,resizable=yes,width=${w},height=${h},top=${y},left=${x}`
      );

      // 1) Initial check
      const resp = await fetch(`${API_BASE}/api/ensure-qbo-auth`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
      });

      let data = null;
      try { data = await resp.json(); } catch {}

      if (resp.ok && data?.ok) {
        // Already authorized — close the placeholder if it exists
        if (popup && !popup.closed) popup.close();
        return true;
      }

      // Show backend-provided error details if any
      if (!resp.ok && data?.error && !data?.redirect) {
        if (popup && !popup.closed) popup.close();
        alert(`QuickBooks auth failed: ${data.detail || data.error}`);
        return false;
      }

      // 2) If we got a redirect, navigate the pre-opened popup
      if (data?.redirect) {
        if (!popup || popup.closed) {
          // Fallback: try to open again (may be blocked if not in user gesture)
          popup = window.open("about:blank", "qbo_oauth",
            `toolbar=no,location=no,status=no,menubar=no,scrollbars=yes,resizable=yes,width=${w},height=${h},top=${y},left=${x}`
          );
          if (!popup) {
            alert("Popup blocked. Please allow popups for QuickBooks login.");
            return false;
          }
        }

        // Support absolute or relative redirect URLs
        const targetUrl = data.redirect.startsWith("http")
          ? data.redirect
          : `${API_BASE}${data.redirect}`;

        try { popup.location = targetUrl; } catch { popup.close(); return false; }

        // Wait until popup closes (5 min timeout)
        await new Promise((resolve, reject) => {
          const start = Date.now();
          const timer = setInterval(() => {
            if (popup.closed) {
              clearInterval(timer);
              resolve();
            } else if (Date.now() - start > 5 * 60 * 1000) {
              clearInterval(timer);
              try { popup.close(); } catch {}
              reject(new Error("QuickBooks login timed out"));
            }
          }, 800);
        });

        // 3) Re-check after popup closes
        const re = await fetch(`${API_BASE}/api/ensure-qbo-auth`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
        });

        let redata = null;
        try { redata = await re.json(); } catch {}

        if (re.ok && redata?.ok) {
          return true;
        }

        if (!re.ok && redata?.error && !redata?.redirect) {
          alert(`QuickBooks auth failed: ${redata.detail || redata.error}`);
          return false;
        }

        // No explicit error but also not ok → treat as cancelled
        return false;
      }

      // No ok, no redirect, no error → treat as failure
      if (popup && !popup.closed) popup.close();
      return false;
    } catch (e) {
      console.error("[ensureQboAuth] error:", e);
      alert("QuickBooks login failed or was cancelled.");
      return false;
    }
  }

  // 📌 give this tab a name so we can re-focus it later
  useEffect(() => {
    window.name = 'mainShipTab';
  }, []);

  const [searchParams] = useSearchParams();
  const targetCompany = searchParams.get("company");
  const targetOrder = searchParams.get("order");
  const jobRefs = useRef({});
  const [jobs, setJobs] = useState([]);
  const [allCompanies, setAllCompanies] = useState([]);
  const [selected, setSelected] = useState([]);
  const [loading, setLoading] = useState(false);
  const [companyInput, setCompanyInput] = useState("");
  /** Outstanding jobs through next 6 weeks for quick-pick cards (sorted on server). */
  const [productionQueue, setProductionQueue] = useState([]);
  const [productionQueueLoading, setProductionQueueLoading] = useState(false);
  const [isPageOverlay, setIsPageOverlay] = useState(false);
  const [pageOverlayText, setPageOverlayText] = useState("");

// Session/login modal + stable API base for redirects
  const [showLoginModal, setShowLoginModal] = useState(false);
  const API_BASE = getBackendOrigin();

  const query = new URLSearchParams(window.location.search);
  const defaultCompany = query.get("company");

  const [isShippingOverlay, setIsShippingOverlay] = useState(false);
  const [shippingStage, setShippingStage] = useState(""); // dynamic overlay message
  const [showBoxModal, setShowBoxModal] = useState(false);
  const [showRateModal, setShowRateModal] = useState(false);
  const [showAddressChoiceModal, setShowAddressChoiceModal] = useState(false);
  const [showOneTimeAddressModal, setShowOneTimeAddressModal] = useState(false);
  const [ratesLoading, setRatesLoading] = useState(false);
  const [boxCounts, setBoxCounts] = useState(() => initialBoxCounts());
  const [boxWeights, setBoxWeights] = useState(() => initialBoxWeights());
  /** @type {Array<{ id: string, L: number, W: number, H: number, weight: number }>} */
  const [customBoxes, setCustomBoxes] = useState([]);
  const [showCustomBoxModal, setShowCustomBoxModal] = useState(false);
  const [customBoxForm, setCustomBoxForm] = useState({
    L: "",
    W: "",
    H: "",
    weight: "",
  });
  const [boxSuggestion, setBoxSuggestion] = useState(null);
  const [boxSuggestionLoading, setBoxSuggestionLoading] = useState(false);
  const [oneTimeShipAddress, setOneTimeShipAddress] = useState(null);
  const [oneTimeAddressForm, setOneTimeAddressForm] = useState({
    companyName: "",
    contactName: "",
    phone: "",
    street1: "",
    street2: "",
    city: "",
    state: "",
    zip: "",
  });
  /** UPS wizard: whether this flow should create a QBO invoice (set when opening box modal). */
  const upsFlowCreateInvoiceRef = useRef(true);
  /** Invoice Early: quote UPS + build the QBO invoice, but no label, no Shipped, no slip. */
  const invoiceEarlyRef = useRef(false);
  /** When true, skip order-specific ship address and use Directory default. */
  const forceDirectoryShipRef = useRef(false);
  const navigate = useNavigate();

  /** Live Shopify Admin payload while shipping a retail order (shipping_lines refresh at ship time). */
  const [shopifyLiveOrder, setShopifyLiveOrder] = useState(null);
  const [shopifyLiveLoading, setShopifyLiveLoading] = useState(false);
  const [shopifyLiveError, setShopifyLiveError] = useState("");

  const selectedJobsForShip = useMemo(
    () => jobs.filter((j) => selected.includes(j.orderId.toString())),
    [jobs, selected]
  );
  const shipmentPieces = useMemo(
    () => buildShipmentPieces(selectedJobsForShip),
    [selectedJobsForShip]
  );
  const selectionIncludesShopify = useMemo(
    () => selectedJobsForShip.some(isShopifyJob),
    [selectedJobsForShip]
  );
  /** Selected jobs already invoiced early: only the UPS ship-only button may be used. */
  const selectionInvoicedEarly = useMemo(
    () => selectedJobsForShip.some((j) => invoicedEarlyLabel(j)),
    [selectedJobsForShip]
  );

  // === useEffect 1: Initial load ===
  useEffect(() => {
    async function loadJobsForCompany(company) {
      try {
        const res = await fetch(
          `${API_BASE}/api/jobs-for-company?company=${encodeURIComponent(company)}`,
          { credentials: "include" }
        );
        if (res.status === 401) {
          setShowLoginModal(true);
          return;
        }
        const data = await res.json();

        if (res.ok) {
          const incompleteJobs = (data.jobs || []).filter(isOpenForShip);

          const updatedJobs = incompleteJobs.map((job) => {
            const left = remainingToShip(job) || parseQtyNumber(job.Quantity ?? job.quantity, 0);
            return {
              ...job,
              shipQty: left,
              ShippedQty: left,
            };
          });

          setJobs(updatedJobs);

          setSelected((prevSelected) =>
            prevSelected.filter((id) =>
              updatedJobs.some((j) => j.orderId.toString() === id)
            )
          );
        } else {
          console.error("Fetch error:", data.error);
        }
      } catch (err) {
        console.error("Error loading jobs:", err);
      }
    }

    async function setup() {
      await fetchCompanyNames();
      if (defaultCompany) {
        setCompanyInput(defaultCompany);
        await loadJobsForCompany(defaultCompany);
      }
    }

    setup();
  }, []);
  // === End useEffect 1 ===

  // Outstanding jobs (due through next 6 weeks) for cards under the search bar
  useEffect(() => {
    let cancelled = false;

    async function loadProductionQueue() {
      try {
        setProductionQueueLoading(true);
        const res = await fetch(`${API_BASE}/api/ship-production-queue`, {
          credentials: "include",
        });
        if (res.status === 401) {
          if (!cancelled) setShowLoginModal(true);
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && Array.isArray(data.jobs)) {
          // Backend returns outstanding jobs with due date through next 6 weeks
          setProductionQueue(data.jobs);
        }
      } catch (e) {
        console.error("ship-production-queue:", e);
      } finally {
        if (!cancelled) setProductionQueueLoading(false);
      }
    }

    loadProductionQueue();
    const t = setInterval(loadProductionQueue, 180000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [API_BASE]);

  // === useEffect 2: Live update polling ===
  useEffect(() => {
    if (!companyInput || !allCompanies.includes(companyInput)) return;

    const interval = setInterval(() => {
      fetch(
        `${getBackendOrigin()}/api/jobs-for-company?company=${encodeURIComponent(companyInput)}`,
        { credentials: "include" }
      )
        .then(res => {
          if (res.status === 401) {
            setShowLoginModal(true);
            throw new Error("unauthorized");
          }
          return res.json();
        })

        .then(data => {
          if (data.jobs) {
            // Keep open + partially shipped jobs (hide only when fully shipped)
            const incompleteJobs = data.jobs.filter(isOpenForShip);

            setJobs(prev => {
              const prevMap = Object.fromEntries(prev.map(j => [j.orderId, j]));
              return incompleteJobs.map(newJob => {
                const existing = prevMap[newJob.orderId];
                const left =
                  remainingToShip(newJob) ||
                  parseQtyNumber(newJob.Quantity ?? newJob.quantity, 0);
                return {
                  ...newJob,
                  shipQty: existing?.shipQty ?? left,
                  ShippedQty: existing?.shipQty ?? left,
                };
              });
            });

            // 🧼 Remove any selected jobs that no longer exist
            setSelected(prevSelected => {
              const newOrderIds = new Set(incompleteJobs.map(j => j.orderId.toString()));
              return prevSelected.filter(id => newOrderIds.has(id));
            });
          }
        })
        .catch(err => console.error("Live update error", err));
    }, 15000);

    return () => clearInterval(interval);
  }, [companyInput, allCompanies]);

  // === End useEffect 2 ===

  // Live Shopify order while “Select boxes” is open (checkout shipping may change up to ship time).
  useEffect(() => {
    if (!showBoxModal || !selectionIncludesShopify) {
      setShopifyLiveOrder(null);
      setShopifyLiveError("");
      setShopifyLiveLoading(false);
      return;
    }
    const ids = getShopifyIdsForSelection(selected, jobs);
    if (ids.length !== 1) {
      setShopifyLiveOrder(null);
      setShopifyLiveError("");
      return;
    }
    let cancelled = false;
    (async () => {
      setShopifyLiveLoading(true);
      setShopifyLiveError("");
      try {
        const res = await fetch(
          `${API_BASE}/api/shopify/admin/order?shopify_order_id=${encodeURIComponent(ids[0])}`,
          { credentials: "include" }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data.error ||
              data.hint ||
              (typeof data.errors === "string" ? data.errors : "") ||
              `HTTP ${res.status}`
          );
        }
        if (!cancelled) setShopifyLiveOrder(data);
      } catch (e) {
        if (!cancelled) {
          setShopifyLiveOrder(null);
          setShopifyLiveError(e?.message || String(e));
        }
      } finally {
        if (!cancelled) setShopifyLiveLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showBoxModal, selectionIncludesShopify, selected, jobs, API_BASE]);

  useEffect(() => {
    // 1) Retry any pending shipment
    const retryPendingShipment = async () => {
      const pending = sessionStorage.getItem("pendingShipment");
      if (!pending) return;

      console.log("🔁 Resuming pending shipment...");
      sessionStorage.removeItem("pendingShipment");
      const rawPending = JSON.parse(pending);
      const historyCompany = rawPending._ship_history_company;
      const payload = { ...rawPending };
      delete payload._ship_history_company;

      const API_BASE = getBackendOrigin();
      const res = await fetch(`${API_BASE}/api/process-shipment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        alert(data.error || "Shipment failed.");
        return;
      }

      openedOnceRef.current = false;
      postShipQboClientLog([
        {
          message: "pending_shipment_resume_ok",
          labels: data?.labels,
          open_label_windows: data?.open_label_windows,
          open_slip_windows: data?.open_slip_windows,
          labels_copied_to_folder: data?.labels_copied_to_folder,
          tracking_numbers: data?.tracking_numbers,
          ...summarizeInvoiceForLog(
            data?.invoice && typeof data.invoice === "string" ? data.invoice : ""
          ),
        },
      ]);
      // Open URLs once (labels/invoice/slips)
      openResultsWindows(data);

      // Refocus current tab
      setTimeout(() => window.focus(), 500);

      recordShipmentHistoryEntry(
        data,
        payload.order_ids,
        jobs,
        historyCompany
      );

      // Build invoice URL for summary page (use the one we just created)
      const invoiceUrl = data?.invoice && typeof data.invoice === "string"
        ? data.invoice.trim()
        : "";
      const qboInvoiceId = String(data?.qbo_invoice_id ?? "").trim();
      const qboRealmId = String(data?.qbo_realm_id ?? "").trim();
      const qboInvoiceEnv = inferQboInvoiceEnv(data, invoiceUrl);
      const search = persistShipmentCompleteQbo(
        invoiceUrl,
        qboInvoiceId,
        qboRealmId,
        qboInvoiceEnv
      );

      navigate({
        pathname: "/shipment-complete",
        search,
        state: {
          shippedOk: true,
          labelsPrinted: Array.isArray(data?.labels) && data.labels.length > 0,
          slipsPrinted: Array.isArray(data?.slips) && data.slips.length > 0,
          invoiceUrl,
          qbo_invoice_id: qboInvoiceId,
          qbo_realm_id: qboRealmId,
          qbo_invoice_env: qboInvoiceEnv,
        },
      });
    };

    retryPendingShipment();

    // 2) If we deep-linked with ?order=..., scroll into view + select
    if (targetOrder && jobs.length > 0) {
      const match = jobs.find(j => j.orderId.toString() === targetOrder);
      if (match) {
        const el = jobRefs.current[targetOrder];
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
        setSelected(prev =>
          prev.includes(targetOrder) ? prev : [...prev, targetOrder]
        );
      }
    }
  }, [jobs, targetOrder, navigate]);

  async function fetchCompanyNames() {
    try {
      setIsPageOverlay(true);
      setPageOverlayText("Loading customers…");

      const res = await fetch(
        `${getBackendOrigin()}/api/company-list`,
        { credentials: "include" }
      );
      const data = await res.json();
      setAllCompanies(data.companies || []);
    } catch (err) {
      console.error("Company fetch failed", err);
    } finally {
      setIsPageOverlay(false);
      setPageOverlayText("");
    }
  }


  async function fetchJobs(company) {
    try {
      setIsPageOverlay(true);
      setPageOverlayText("Loading jobs…");

      const res = await fetch(
        `${getBackendOrigin()}/api/jobs-for-company?company=${encodeURIComponent(company)}`,
        { credentials: "include" }
      );
      if (res.status === 401) {
        setShowLoginModal(true);
        return;
      }

      const data = await res.json();
      if (res.ok) {
        // Keep open + partially shipped jobs (hide only when fully shipped)
        const incompleteJobs = data.jobs.filter(isOpenForShip);

        const jobsWithQty = incompleteJobs.map((job) => {
          const left =
            remainingToShip(job) || parseQtyNumber(job.Quantity ?? job.quantity, 0);
          return { ...job, shipQty: left, ShippedQty: left };
        });
        setJobs(jobsWithQty);
        setSelected(prev =>
          prev.filter(id => jobsWithQty.some(j => j.orderId.toString() === id))
        );
      } else {
        alert(data.error || "Failed to load jobs");
      }
    } catch (err) {
      console.error("Error loading jobs:", err);
      alert("Error loading jobs.");
    } finally {
      setIsPageOverlay(false);
      setPageOverlayText("");
    }
  }



  const handleSelectCompany = (e) => {
    const value = e.target.value;
    setCompanyInput(value);
    if (allCompanies.includes(value)) {
      fetchJobs(value);
    }
  };

  /** Same outcome as choosing a valid company in the search field. */
  const openCompanyInShip = (companyName) => {
    const name = String(companyName || "").trim();
    if (!name) return;
    setCompanyInput(name);
    fetchJobs(name);
  };

  const toggleSelect = (orderId) => {
    const idStr = orderId.toString();
    setSelected((prev) =>
      prev.includes(idStr)
        ? prev.filter((id) => id !== idStr)
        : [...prev, idStr]
    );
  };

  const handleSelectAll = () => {
    const allOrderIds = jobs.map(job => job.orderId.toString());
    setSelected(allOrderIds);
  };

  const goToBoxSelect = () => {
    try {
      sessionStorage.setItem(
        "ship.selected",
        JSON.stringify({ selected, jobs })
      );
    } catch {}
    navigate("/box-select", { state: { selected, jobsSnapshot: jobs } });
  };


  const promptDimensionsForProduct = (product) => {
    return new Promise((resolve) => {
      const container = document.createElement("div");
      container.style.display = "flex";
      container.style.flexDirection = "column";
      container.style.fontSize = "1rem";

      const label = document.createElement("label");
      label.innerText = `Enter dimensions for "${product}" (in inches):`;
      label.style.marginBottom = "0.5rem";

      const inputL = document.createElement("input");
      const inputW = document.createElement("input");
      const inputH = document.createElement("input");

      [inputL, inputW, inputH].forEach((input, i) => {
        input.placeholder = ["Length", "Width", "Height"][i];
        input.type = "number";
        input.style.marginBottom = "0.5rem";
        input.style.padding = "0.25rem";
        input.style.fontSize = "1rem";
      });

      const submitBtn = document.createElement("button");
      submitBtn.innerText = "Save";
      submitBtn.style.padding = "0.5rem";
      submitBtn.style.fontSize = "1rem";

      submitBtn.onclick = async () => {
        const length = inputL.value;
        const width = inputW.value;
        const height = inputH.value;

        if (!length || !width || !height) {
          alert("Please enter all three dimensions.");
          return;
        }

        try {
          const res = await fetch(
            `${getBackendOrigin()}/api/process-shipment`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify(parsed),
            }
          );
          const data = await res.json();
          if (res.ok) {
            document.body.removeChild(dialog);
            resolve(true);
          } else {
            alert(`Failed to set volume: ${data.error}`);
            resolve(false);
          }
        } catch (err) {
          alert("Failed to save volume.");
          resolve(false);
        }
      };

      container.appendChild(label);
      container.appendChild(inputL);
      container.appendChild(inputW);
      container.appendChild(inputH);
      container.appendChild(submitBtn);

      const dialog = document.createElement("div");
      dialog.style.position = "fixed";
      dialog.style.top = "50%";
      dialog.style.left = "50%";
      dialog.style.transform = "translate(-50%, -50%)";
      dialog.style.backgroundColor = "#fff";
      dialog.style.padding = "1rem";
      dialog.style.border = "1px solid #ccc";
      dialog.style.borderRadius = "8px";
      dialog.style.zIndex = 9999;
      dialog.appendChild(container);

      document.body.appendChild(dialog);
    });
  };

  /** Shared POST /api/process-shipment + completion navigation. */
  const runShipmentCore = async (shipmentBody) => {
    const oidList = [...(shipmentBody.order_ids || [])].map(String);
    const jobsInvolved = jobs.filter((j) =>
      oidList.includes(String(j.orderId))
    );
    const shipmentHasShopify = jobsInvolved.some(isShopifyJob);

    const mergedBody = {
      ...shipmentBody,
      skip_invoice:
        shipmentHasShopify ||
        (shipmentBody.skip_invoice !== undefined
          ? Boolean(shipmentBody.skip_invoice)
          : false),
    };

    openedOnceRef.current = false;
    setIsShippingOverlay(true);
    setLoading(true);

    const needsQbo = !mergedBody.skip_invoice;

    try {
      if (needsQbo) {
        setShippingStage("🔐 Checking QuickBooks login…");
        const authed = await ensureQboAuth();
        if (!authed) {
          setIsShippingOverlay(false);
          setLoading(false);
          alert("QuickBooks login failed or was cancelled.");
          return;
        }
      }

      {
        const si = mergedBody.skip_invoice;
        const su = mergedBody.skip_ups === true;
        let msg = "📦 Processing shipment…";
        if (mergedBody.invoice_early) msg = "🧾 Creating early invoice (no label, nothing marked shipped)…";
        else if (!su && si) msg = "📦 Creating labels & packing slip (no invoice)…";
        else if (!su && !si) msg = "📦 Creating labels, invoice, packing slip…";
        else if (su && !si) msg = "📦 Creating invoice & packing slip (no UPS)…";
        else msg = "📦 Creating packing slip…";
        setShippingStage(msg);
      }
      const API_BASE = getBackendOrigin();
      let shipData;
      try {
        postShipQboClientLog([
          {
            message: "process_shipment_client_send",
            skip_invoice: mergedBody.skip_invoice,
            skip_ups: mergedBody.skip_ups,
            shipping_method: mergedBody.shipping_method,
            service_code: mergedBody.service_code,
            ups_purchased_rate: mergedBody.ups_purchased_rate,
            package_count: Array.isArray(mergedBody.packages) ? mergedBody.packages.length : 0,
            order_ids: mergedBody.order_ids,
          },
        ]);
        const shipRes = await fetch(`${API_BASE}/api/process-shipment`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(mergedBody),
        });
        const data = await shipRes.json();
        if (!shipRes.ok) {
          console.warn("process-shipment error:", data.error);
          throw new Error(data.error || `HTTP ${shipRes.status}`);
        }
        shipData = data;
      } catch (procErr) {
        console.error("process-shipment failed:", procErr);
        throw procErr;
      }

      postShipQboClientLog([
        {
          message: "process_shipment_client_received",
          skip_invoice: mergedBody.skip_invoice,
          skip_ups: mergedBody.skip_ups,
          order_ids: mergedBody.order_ids,
          labels: shipData?.labels,
          open_label_windows: shipData?.open_label_windows,
          open_slip_windows: shipData?.open_slip_windows,
          labels_copied_to_folder: shipData?.labels_copied_to_folder,
          tracking_numbers: shipData?.tracking_numbers,
          qbo_invoice_id: shipData?.qbo_invoice_id,
          qbo_realm_id: shipData?.qbo_realm_id,
          ...summarizeInvoiceForLog(
            shipData?.invoice && typeof shipData.invoice === "string"
              ? shipData.invoice
              : ""
          ),
        },
      ]);

      if (shipData.redirect) {
        const firstId = (mergedBody.order_ids || [])[0];
        const firstJob = jobs.find((j) => String(j.orderId) === String(firstId));
        const companyHint =
          (firstJob &&
            (firstJob["Company Name"] ||
              firstJob.companyName ||
              firstJob.company)) ||
          companyInput.trim() ||
          "";
        sessionStorage.setItem(
          "pendingShipment",
          JSON.stringify({
            ...mergedBody,
            _ship_history_company: String(companyHint || "").trim(),
          })
        );
        window.location.href = `${API_BASE}${shipData.redirect}`;
        return;
      }

      setIsShippingOverlay(false);
      setLoading(false);
      setShowBoxModal(false);
      setShowRateModal(false);
      setBoxCounts(initialBoxCounts());
      setBoxWeights(initialBoxWeights());

      const invoiceUrl =
        shipData.invoice && typeof shipData.invoice === "string"
          ? shipData.invoice.trim()
          : "";
      const qboInvoiceId = String(shipData?.qbo_invoice_id ?? "").trim();
      const qboRealmId = String(shipData?.qbo_realm_id ?? "").trim();
      const qboInvoiceEnv = inferQboInvoiceEnv(shipData, invoiceUrl);
      const search = persistShipmentCompleteQbo(
        invoiceUrl,
        qboInvoiceId,
        qboRealmId,
        qboInvoiceEnv
      );

      try {
        sessionStorage.setItem(
          "jrco_lastSlipUrl",
          Array.isArray(shipData.slips) && shipData.slips[0] ? shipData.slips[0] : ""
        );
      } catch { /* ignore */ }

      try {
        sessionStorage.setItem(
          "jrco_lastShipmentCompleteSummary",
          JSON.stringify({
            shippedOk: !mergedBody.invoice_early,
            invoiceEarly: Boolean(mergedBody.invoice_early),
            invoiceEarlyLabel: shipData?.invoice_early_label || "",
            shippingLineAmt: shipData?.shipping_line_amt ?? null,
            labelsPrinted:
              Array.isArray(shipData.labels) && shipData.labels.length > 0,
            slipsPrinted:
              Array.isArray(shipData.slips) && shipData.slips.length > 0,
            t: Date.now(),
          })
        );
      } catch {
        /* ignore */
      }

      openResultsWindows(shipData);
      setTimeout(() => window.focus(), 500);

      const tracks = shipData?.tracking_numbers;
      if (
        shipmentHasShopify &&
        Array.isArray(tracks) &&
        tracks.length > 0
      ) {
        const sidList = getShopifyIdsForSelection(
          mergedBody.order_ids,
          jobs
        );
        if (sidList.length === 1) {
          try {
            const res = await fetch(
              `${API_BASE}/api/shopify/admin/fulfill`,
              {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  shopify_order_id: sidList[0],
                  tracking_numbers: tracks,
                  notify_customer: true,
                }),
              }
            );
            const fd = await res.json().catch(() => ({}));
            const adminUrl =
              fd.admin_order_url || shopifyLiveOrder?.admin_order_url || "";
            if (!res.ok) {
              console.warn("Shopify fulfill:", fd);
              alert(
                fd.error ||
                  (typeof fd.errors === "string" ? fd.errors : "") ||
                  `Shopify fulfill failed (${res.status}). You can still fulfill and print the packing slip from Shopify admin.`
              );
            }
            if (adminUrl) {
              window.open(adminUrl, "_blank", "noopener,noreferrer");
            }
          } catch (fe) {
            console.error(fe);
            alert(
              fe?.message ||
                "Shopify fulfillment request failed. Add tracking in Shopify admin if needed."
            );
          }
        }
      }

      if (!mergedBody.invoice_early) {
        recordShipmentHistoryEntry(
          shipData,
          mergedBody.order_ids,
          jobs,
          companyInput.trim()
        );
      }

      setShippingStage("✅ Complete!");
      navigate({
        pathname: "/shipment-complete",
        search,
        state: {
          shippedOk: !mergedBody.invoice_early,
          invoiceEarly: Boolean(mergedBody.invoice_early),
          invoiceEarlyLabel: shipData?.invoice_early_label || "",
          shippingLineAmt: shipData?.shipping_line_amt ?? null,
          labelsPrinted:
            Array.isArray(shipData.labels) && shipData.labels.length > 0,
          slipsPrinted:
            Array.isArray(shipData.slips) && shipData.slips.length > 0,
          invoiceUrl,
          qbo_invoice_id: qboInvoiceId,
          qbo_realm_id: qboRealmId,
          qbo_invoice_env: qboInvoiceEnv,
        },
      });
    } catch (err) {
      console.error(err);
      alert(err?.message || "Failed to ship.");
      setLoading(false);
      setIsShippingOverlay(false);
    }
  };

  const refreshJobsForCurrentCompany = async () => {
    const company = companyInput.trim();
    if (!company) return;
    try {
      const res = await fetch(
        `${API_BASE}/api/jobs-for-company?company=${encodeURIComponent(company)}`,
        { credentials: "include" }
      );
      if (res.status === 401) {
        setShowLoginModal(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        console.error("Fetch error:", data.error);
        return;
      }
      const incompleteJobs = (data.jobs || []).filter(isOpenForShip);
      const updatedJobs = incompleteJobs.map((job) => {
        const left =
          remainingToShip(job) || parseQtyNumber(job.Quantity ?? job.quantity, 0);
        return {
          ...job,
          shipQty: left,
          ShippedQty: left,
        };
      });
      setJobs(updatedJobs);
      setSelected((prevSelected) =>
        prevSelected.filter((id) =>
          updatedJobs.some((j) => j.orderId.toString() === id)
        )
      );
    } catch (err) {
      console.error("Error refreshing jobs:", err);
    }
  };

  const handleMarkAsShipped = async () => {
    const shopifySelected = selected.filter((id) => {
      const j = jobs.find((x) => String(x.orderId) === String(id));
      return j && isShopifyJob(j);
    });
    if (shopifySelected.length === 0) {
      alert("Select at least one Shopify order.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/mark-shipped`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          order_ids: shopifySelected,
          shipped_quantities: Object.fromEntries(
            jobs
              .filter((j) => shopifySelected.includes(j.orderId.toString()))
              .map((j) => [j.orderId, j.shipQty])
          ),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      await refreshJobsForCurrentCompany();
      setSelected([]);
    } catch (err) {
      console.error(err);
      alert(err?.message || "Failed to mark as shipped.");
    } finally {
      setLoading(false);
    }
  };

  const handleBillOnly = async () => {
    if (selected.length === 0) {
      alert("Select at least one job to ship.");
      return;
    }
    if (selectionIncludesShopify) {
      alert("QuickBooks billing is not used for Shopify retail orders.");
      return;
    }
    if (selectionInvoicedEarly) {
      alert(
        "These jobs were already invoiced early. Use the UPS ship-only button so the customer isn't billed twice."
      );
      return;
    }
    await runShipmentCore({
      order_ids: selected,
      boxes: [],
      boxes_summary: [],
      packages: [],
      shipped_quantities: Object.fromEntries(
        jobs
          .filter((j) => selected.includes(j.orderId.toString()))
          .map((j) => [j.orderId, j.shipQty])
      ),
      shipping_method: "Bill only (no UPS)",
      skip_ups: true,
      ups_purchased_rate: 0,
      skip_invoice: false,
      qboEnv: "production",
    });
  };

  // 1) State for live UPS rates
  const [shippingOptions, setShippingOptions] = useState([]);

  // Never rate a hidden 3-box sample set — that quotes several large packages and
  // looks like "double" (or worse) vs a single box on UPS.com.

  // 3) Static shipper
  const shipper = {
    Name:          "JR & Co.",
    AttentionName: "Justin Eckard",
    Phone:         "678-294-5350",
    Address: {
      AddressLine1:      "1384 Buford Business Blvd",
      AddressLine2:      "Suite 300",
      City:              "Buford",
      StateProvinceCode: "GA",
      PostalCode:        "30518",
      CountryCode:       "US"
    }
  };

  // 4) Simple notifier. If you already have a toast system, use that instead.
  // Copyable error banner
  const [errorInfo, setErrorInfo] = useState(null);

  function notify(message, detail = null) {
    const text = [message, detail]
      .filter(Boolean)
      .map(v => (typeof v === "string" ? v : JSON.stringify(v, null, 2)))
      .join("\n");
    console.error(text);
    setErrorInfo({ text, ts: new Date().toISOString() });
  }

  // (Optional) route any window.alert(...) into the banner too
  useEffect(() => {
    const prev = window.alert;
    window.alert = (m) => notify(String(m || "Alert"));
    return () => { window.alert = prev; };
  }, []);


  // 5) Helper to fetch live UPS rates (with Directory fallback + multi-endpoint retry)
  /**
   * @param {Array<{L:number,W:number,H:number,weight:number}>|null} packagesFlatOverride
   * @param {{companyName:string,contactName:string,phone:string,street1:string,street2:string,city:string,state:string,zip:string,country?:string}|null} shipToOverride
   */
  const fetchRates = async (packagesFlatOverride = null, shipToOverride = null) => {
    if (selected.length === 0) {
      setShippingOptions([]);
      return;
    }

    // Pick one selected job (first one)
    const jobToShip = jobs.find(j => selected.includes(j.orderId.toString()));
    if (!jobToShip) {
      console.warn("No matching job for selected IDs:", selected);
      setShippingOptions([]);
      return;
    }

    // ---- helpers (scoped to this function) ----
    const get = (obj, key) => (obj && obj[key] != null ? String(obj[key]).trim() : "");

    // Build recipient from a row using Directory shipping headers
    const buildRecipientFrom = (row) => ({
      Name:          get(row, "Company Name"),
      AttentionName:
        get(row, "Shipping Attention") ||
        get(row, "Shipping ATTN") ||
        get(row, "Ship ATTN") ||
        get(row, "Receiving Attention") ||
        `${get(row, "Contact First Name")} ${get(row, "Contact Last Name")}`.trim(),
      Phone:         get(row, "Shipping Phone") || get(row, "Phone Number"),
      Address: {
        AddressLine1:      get(row, "Shipping Street Address 1") || get(row, "Street Address 1"),
        AddressLine2:      get(row, "Shipping Street Address 2") || get(row, "Street Address 2"),
        AddressLine3:      get(row, "Shipping Address 3"),
        City:              get(row, "Shipping City") || get(row, "City"),
        StateProvinceCode: toStateAbbr(get(row, "Shipping State") || get(row, "State")),
        PostalCode:        toZip5(get(row, "Shipping Zip") || get(row, "Shipping Zip Code") || get(row, "Zip Code")),
        CountryCode:       "US"
      }
    });

    const orderShipAddress =
      !shipToOverride && !forceDirectoryShipRef.current
        ? getOrderShipAddressFromJob(jobToShip)
        : null;

    // 1) One-time override, then order-specific address on file, then sheet row
    let recipient = shipToOverride
      ? toRecipientFromOneTimeAddress(normalizeOneTimeAddress(shipToOverride))
      : orderShipAddress
        ? toRecipientFromOneTimeAddress(orderShipAddress)
        : buildRecipientFrom(jobToShip);

    // If order-ship path is missing ZIP/state, re-read from the selected job row (sheet cols past AZ).
    if (
      (shipToOverride || orderShipAddress) &&
      (!recipient.Address.PostalCode || recipient.Address.PostalCode.length !== 5)
    ) {
      const refreshed = getOrderShipAddressFromJob(jobToShip);
      if (refreshed) {
        recipient = toRecipientFromOneTimeAddress(refreshed);
      }
    }

    // 2) If missing anything important, fetch from Directory by company name
    const needsDirectory = !recipient.Address.AddressLine1 ||
      !recipient.Address.City ||
      !recipient.Address.StateProvinceCode ||
      recipient.Address.StateProvinceCode.length !== 2 ||
      !recipient.Address.PostalCode ||
      recipient.Address.PostalCode.length !== 5;

    const companyName =
      get(jobToShip, "Company Name") ||
      jobToShip.Company ||
      jobToShip.Customer ||
      "";

    if (needsDirectory && companyName) {
      const API_BASE = getBackendOrigin();
      try {
        const dirRes = await fetch(
          `${API_BASE}/api/directory-row?company=${encodeURIComponent(companyName)}`,
          { credentials: "include" }
        );
        if (dirRes.ok) {
          const dirRow = await dirRes.json();
          const dirRecipient = buildRecipientFrom(dirRow);
          if (!shipToOverride && !orderShipAddress) {
            recipient = dirRecipient;
          } else {
            recipient = {
              ...recipient,
              Name: recipient.Name || dirRecipient.Name,
              AttentionName: recipient.AttentionName || dirRecipient.AttentionName,
              Phone: recipient.Phone || dirRecipient.Phone,
              Address: {
                ...recipient.Address,
                AddressLine1: recipient.Address.AddressLine1 || dirRecipient.Address.AddressLine1,
                AddressLine2: recipient.Address.AddressLine2 || dirRecipient.Address.AddressLine2,
                AddressLine3: recipient.Address.AddressLine3 || dirRecipient.Address.AddressLine3,
                City: recipient.Address.City || dirRecipient.Address.City,
                StateProvinceCode:
                  recipient.Address.StateProvinceCode?.length === 2
                    ? recipient.Address.StateProvinceCode
                    : dirRecipient.Address.StateProvinceCode,
                PostalCode:
                  recipient.Address.PostalCode?.length === 5
                    ? recipient.Address.PostalCode
                    : dirRecipient.Address.PostalCode,
                CountryCode: recipient.Address.CountryCode || dirRecipient.Address.CountryCode,
              },
            };
          }
        } else {
          console.warn("Directory fetch failed:", await dirRes.text());
        }
      } catch (e) {
        console.warn("Directory fetch error:", e);
      }
    }

    const zipState = reconcileStateWithZip(
      recipient.Address.StateProvinceCode,
      recipient.Address.PostalCode
    );
    if (zipState.zip) recipient.Address.PostalCode = zipState.zip;
    if (zipState.state) {
      if (zipState.corrected) {
        console.warn("Corrected ship-to state from ZIP", {
          from: recipient.Address.StateProvinceCode,
          to: zipState.state,
          zip: zipState.zip,
        });
      }
      recipient.Address.StateProvinceCode = zipState.state;
    }

    // 3) Final validation
    const missing = [];
    if (!recipient.Address.AddressLine1) missing.push("street");
    if (!recipient.Address.City) missing.push("city");
    if (!recipient.Address.StateProvinceCode || recipient.Address.StateProvinceCode.length !== 2) missing.push("2-letter state");
    if (!recipient.Address.PostalCode || recipient.Address.PostalCode.length !== 5) missing.push("5-digit ZIP");

    if (missing.length) {
      console.warn("Address still incomplete after Directory lookup", { jobToShip, recipient, missing });
      notify(`Recipient address is incomplete (missing: ${missing.join(", ")}).`);
      setShippingOptions([{ method: "Manual Shipping", rate: "N/A", delivery: "TBD" }]);
      return;
    }

    // 4) Build packages: wizard override, else defaults
    let boxesToUse;
    if (packagesFlatOverride && packagesFlatOverride.length > 0) {
      boxesToUse = packagesFlatOverride.map((p) => {
        const d = orderUpsBoxDims(p.L, p.W, p.H);
        return {
          PackagingType: "02",
          Weight: Number(p.weight) || 1,
          Dimensions: {
            Length: d.L,
            Width: d.W,
            Height: d.H,
          },
        };
      });
    } else {
      notify("Add at least one box before requesting UPS rates.");
      setShippingOptions([{ method: "Manual Shipping", rate: "N/A", delivery: "TBD" }]);
      return;
    }

    // 5) Optional manual path
    if (SKIP_UPS) {
      setShippingOptions([{ method: "Manual Shipping", rate: "N/A", delivery: "TBD" }]);
      return;
    }

    // 6) Post with a mega-compatible payload; if 400, retry with minimal legacy shape
    const API_BASE = getBackendOrigin();
    const ratesUrl =
      (process.env.REACT_APP_RATES_URL && process.env.REACT_APP_RATES_URL.trim()) ||
      `${API_BASE}/api/rate`;

    // Ensure non-empty names for both parties
    const fallbackRecipientName =
      (recipient?.Name && String(recipient.Name).trim()) ||
      (jobToShip?.["Company Name"] && String(jobToShip["Company Name"]).trim()) ||
      (jobToShip?.Company && String(jobToShip.Company).trim()) ||
      "Unknown";
    const fallbackShipperName =
      (shipper?.Name && String(shipper.Name).trim()) || "JR & Co.";

    // Extract normalized address values once
    const normParty = (p, fallbackName) => {
      const Name = (p?.Name && String(p.Name).trim()) || fallbackName;
      const AttentionName = p?.AttentionName || "";
      const Phone = p?.Phone || "";
      const A1 = p?.Address?.AddressLine1 || "";
      const A2 = p?.Address?.AddressLine2 || "";
      const A3 = p?.Address?.AddressLine3 || "";
      const City = p?.Address?.City || "";
      const State = p?.Address?.StateProvinceCode || "";
      const Zip = p?.Address?.PostalCode || "";
      const Ctry = p?.Address?.CountryCode || "US";
      return { Name, AttentionName, Phone, A1, A2, A3, City, State, Zip, Ctry };
    };

    const recip = normParty({ ...recipient, Name: fallbackRecipientName }, fallbackRecipientName);
    const shipr = normParty({ ...shipper,   Name: fallbackShipperName   }, fallbackShipperName);

    // Build package variants with every field name the server might want
    const packagesMega = (boxesToUse || []).map((pkg) => {
      const Wt = Number(pkg.Weight) || 1;
      const Lg = Number(pkg.Dimensions?.Length) || 1;
      const Wd = Number(pkg.Dimensions?.Width) || 1;
      const Hg = Number(pkg.Dimensions?.Height) || 1;
      const PackType = pkg.PackagingType || "02";
      return {
        // Canonical UPS-style
        PackagingType: PackType,
        Weight: Wt,
        Dimensions: {
          Length: Lg,
          Width: Wd,
          Height: Hg,
          // single-letter aliases
          L: Lg,
          W: Wd,
          H: Hg,
          Unit: "IN",
        },
        // Flat + camel variants
        packagingType: PackType,
        weight: Wt,
        weightUnit: "LB",
        dimensions: {
          length: Lg,
          width: Wd,
          height: Hg,
          unit: "IN",
          L: Lg,
          W: Wd,
          H: Hg,
        },
        // Top-level variants
        Length: Lg,
        Width: Wd,
        Height: Hg,
        L: Lg,
        W: Wd,
        H: Hg,
        dimUnit: "IN",
      };
    });

    // Party variants: include nested PascalCase, nested camel, and flat legacy keys
    const partyVariants = ({ Name, AttentionName, Phone, A1, A2, A3, City, State, Zip, Ctry }) => ({
      // Nested PascalCase
      Name,
      AttentionName,
      Phone,
      Address: {
        AddressLine1: A1,
        AddressLine2: A2,
        AddressLine3: A3,
        City,
        StateProvinceCode: State,
        PostalCode: Zip,
        CountryCode: Ctry,
      },
      // Nested camel
      name: Name,
      attentionName: AttentionName,
      phone: Phone,
      address: {
        addressLine1: A1,
        addressLine2: A2,
        addressLine3: A3,
        city: City,
        state: State,
        postalCode: Zip,
        countryCode: Ctry,
      },
      // Flat camel
      addressLine1: A1,
      addressLine2: A2,
      addressLine3: A3,
      city: City,
      state: State,
      postalCode: Zip,
      countryCode: Ctry,
      // Legacy flat
      attention: AttentionName,
      addr1: A1,
      addr2: A2,
      addr3: A3,
      zip: Zip,
      country: Ctry,
    });

    const recipientAll = partyVariants(recip);
    const shipperAll   = partyVariants(shipr);

    // Mega payload: include multiple shapes simultaneously so backend can pick what it needs
    const megaPayload = {
      shipper:   shipperAll,
      recipient: recipientAll,
      from:      shipperAll,
      to:        recipientAll,
      packages:  packagesMega,
    };

    console.log("🔎 UPS rates POST (mega) →", { url: ratesUrl, payload: megaPayload });

    // Helper to POST and parse
    const postAndParse = async (url, payload) => {
      const res = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const raw = await res.text();
      let body = null;
      try { body = JSON.parse(raw); } catch { /* keep raw string */ }
      return { res, raw, body };
    };

    try {
      // First attempt: mega payload (covers name/addr1/L/W/H/etc.)
      let { res, raw, body } = await postAndParse(ratesUrl, megaPayload);

      // If still a schema complaint, try a minimal legacy-only payload
      if (res.status === 400) {
        const legacyOnly = {
          shipper: {
            name: shipr.Name,
            attention: shipr.AttentionName,
            phone: shipr.Phone,
            addr1: shipr.A1,
            addr2: shipr.A2,
            addr3: shipr.A3,
            city: shipr.City,
            state: shipr.State,
            zip:   shipr.Zip,
            country: shipr.Ctry,
          },
          recipient: {
            name: recip.Name,
            attention: recip.AttentionName,
            phone: recip.Phone,
            addr1: recip.A1,
            addr2: recip.A2,
            addr3: recip.A3,
            city: recip.City,
            state: recip.State,
            zip:   recip.Zip,
            country: recip.Ctry,
          },
          packages: (boxesToUse || []).map((pkg) => {
            const Wt = Number(pkg.Weight) || 1;
            const Lg = Number(pkg.Dimensions?.Length) || 1;
            const Wd = Number(pkg.Dimensions?.Width) || 1;
            const Hg = Number(pkg.Dimensions?.Height) || 1;
            return {
              packagingType: pkg.PackagingType || "02",
              weight: Wt,
              length: Lg,
              width: Wd,
              height: Hg,
              L: Lg,
              W: Wd,
              H: Hg,
              dimUnit: "IN",
              weightUnit: "LB",
            };
          }),
        };

        console.warn("⚠️  400 on mega payload — retrying with minimal legacy-only payload");
        ({ res, raw, body } = await postAndParse(ratesUrl, legacyOnly));
      }

      if (!res.ok) {
        const detail = (body && (body.error || body.message || body.detail)) || raw || `HTTP ${res.status}`;
        console.error(`❌ UPS rates failed at ${ratesUrl} [${res.status}]:`, detail, body);
        notify(`UPS rates error [${res.status}]: ${String(detail).slice(0, 500)}`);
        setShippingOptions([{ method: "Manual Shipping", rate: "N/A", delivery: "TBD" }]);
        return;
      }

      const optionsLocal = Array.isArray(body)
        ? body
        : (body?.options || body?.rates || []);
      console.log("✅ UPS rates response ←", optionsLocal, { status: res.status, body });

      if (!Array.isArray(optionsLocal) || optionsLocal.length === 0) {
        const detail = (body && (body.error || body.message)) || "empty options list";
        notify(`No live UPS rates returned (${detail}); using manual shipping.`);
        setShippingOptions([{ method: "Manual Shipping", rate: "N/A", delivery: "TBD" }]);
        return;
      }

      setShippingOptions(optionsLocal);
      return;
    } catch (err) {
      console.error("UPS rate error:", err);
      notify(`UPS rates error: ${(err && err.message) || String(err)}`);
      setShippingOptions([{ method: "Manual Shipping", rate: "N/A", delivery: "TBD" }]);
      return;
    }
  };

  const bumpBoxCount = (id, delta) => {
    setBoxCounts((c) => {
      const next = { ...c };
      const cur = Math.floor(Number(next[id]) || 0);
      next[id] = Math.max(0, cur + delta);
      return next;
    });
  };

  const setBoxCountDirect = (id, rawVal) => {
    const v = Math.max(0, Math.floor(Number(rawVal) || 0));
    setBoxCounts((c) => ({ ...c, [id]: v }));
  };

  const applyBoxSuggestion = () => {
    const sug = boxSuggestion;
    if (!sug) return;
    const next = initialBoxCounts();
    const counts = sug.box_counts || {};
    SHIP_BOX_PRESETS.forEach((p) => {
      next[p.id] = Math.max(0, Math.floor(Number(counts[p.id]) || 0));
    });
    setBoxCounts(next);
    const customs = (sug.custom_boxes || []).map((c, i) => ({
      id: `suggested-custom-${Date.now()}-${i}`,
      L: Number(c.L),
      W: Number(c.W),
      H: Number(c.H),
      weight: Number(c.weight) || 1,
    }));
    setCustomBoxes(customs);
  };

  const fetchBoxSuggestion = async (pieces) => {
    setBoxSuggestionLoading(true);
    setBoxSuggestion(null);
    try {
      const res = await fetch(`${API_BASE}/api/suggest-boxes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ pieces: pieces || [] }),
      });
      const data = await res.json().catch(() => ({}));
      // Never auto-apply — only show an optional suggestion the operator can tap.
      if (res.ok && data?.suggestion) {
        setBoxSuggestion(data.suggestion);
      } else {
        setBoxSuggestion(null);
      }
    } catch (e) {
      console.warn("suggest-boxes failed:", e);
      setBoxSuggestion(null);
    } finally {
      setBoxSuggestionLoading(false);
    }
  };

  const handleCustomBoxFormChange = (e) => {
    const { name, value } = e.target;
    setCustomBoxForm((prev) => ({ ...prev, [name]: value }));
  };

  const submitCustomBox = () => {
    const L = parseFloat(String(customBoxForm.L).trim());
    const W = parseFloat(String(customBoxForm.W).trim());
    const H = parseFloat(String(customBoxForm.H).trim());
    const weight = parseFloat(String(customBoxForm.weight).trim());
    if (![L, W, H, weight].every((n) => Number.isFinite(n) && n > 0)) {
      alert(
        "Enter positive numbers for length, width, height (inches) and weight (lbs)."
      );
      return;
    }
    const ordered = orderUpsBoxDims(L, W, H);
    const limitNotes = upsSmallPackageLimitNotes(
      ordered.L,
      ordered.W,
      ordered.H,
      weight
    );
    if (limitNotes.length) {
      alert(`UPS may reject this box: ${limitNotes.join("; ")}.`);
    }
    const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    setCustomBoxes((prev) => [...prev, { id, ...ordered, weight }]);
    setCustomBoxForm({ L: "", W: "", H: "", weight: "" });
    setShowCustomBoxModal(false);
  };

  const removeCustomBox = (id) => {
    setCustomBoxes((prev) => prev.filter((c) => c.id !== id));
  };

  const readJobField = (job = {}, ...names) => {
    for (const name of names) {
      const direct = job?.[name];
      if (direct != null && String(direct).trim() !== "") return direct;
    }
    const wanted = new Set(names.map((n) => String(n).trim().toLowerCase()));
    for (const [key, value] of Object.entries(job || {})) {
      if (value == null || String(value).trim() === "") continue;
      if (wanted.has(String(key).trim().toLowerCase())) return value;
    }
    return "";
  };

  const normalizeOneTimeAddress = (raw = {}) => {
    const zipState = reconcileStateWithZip(raw.state, raw.zip);
    return {
      companyName: String(raw.companyName || "").trim(),
      contactName: String(raw.contactName || "").trim(),
      phone: String(raw.phone || "").trim(),
      street1: String(raw.street1 || "").trim(),
      street2: String(raw.street2 || "").trim(),
      city: String(raw.city || "").trim(),
      state: zipState.state,
      zip: zipState.zip,
      country: "US",
    };
  };

  const validateOneTimeAddress = (raw = {}) => {
    const a = normalizeOneTimeAddress(raw);
    if (!a.street1 || !a.city || a.state.length !== 2 || a.zip.length !== 5) {
      return {
        ok: false,
        message: "Please enter a valid one-time address (street, city, 2-letter state, 5-digit ZIP).",
      };
    }
    return { ok: true, value: a };
  };

  const toRecipientFromOneTimeAddress = (addr = {}) => ({
    Name: addr.companyName || "Recipient",
    AttentionName: addr.contactName || "",
    Phone: addr.phone || "",
    Address: {
      AddressLine1: addr.street1 || "",
      AddressLine2: addr.street2 || "",
      City: addr.city || "",
      StateProvinceCode: addr.state || "",
      PostalCode: addr.zip || "",
      CountryCode: "US",
    },
  });

  /** Map normalized one-time / order address to backend ship_to_override shape. */
  const toShipToOverrideApiPayload = (addr = {}) => {
    const a = normalizeOneTimeAddress(addr);
    if (!a.street1) return null;
    return {
      name: a.companyName || a.contactName || "Recipient",
      attention_name: a.contactName || "",
      phone: a.phone || "",
      addr1: a.street1,
      addr2: a.street2 || "",
      city: a.city,
      state: a.state,
      zip: a.zip,
      country: a.country || "US",
    };
  };

  const orderShipAddressFromJobRow = (job = {}) => {
    const street1 = String(readJobField(job, "Order Ship Street 1", "Order Ship Street1") || "").trim();
    if (!street1) return null;
    return normalizeOneTimeAddress({
      companyName: readJobField(job, "Order Ship Company"),
      contactName: readJobField(job, "Order Ship Contact"),
      phone: readJobField(job, "Order Ship Phone"),
      street1,
      street2: readJobField(job, "Order Ship Street 2", "Order Ship Street2"),
      city: readJobField(job, "Order Ship City"),
      state: readJobField(job, "Order Ship State"),
      zip: readJobField(job, "Order Ship ZIP", "Order Ship Zip", "Order Ship Zip Code"),
    });
  };

  const isBackProductJob = (job = {}) =>
    String(job.Product || job.product || "").toLowerCase().includes("back");

  const jobsByOrderId = useMemo(
    () => new Map(jobs.map((j) => [String(j.orderId), j])),
    [jobs]
  );

  const getPairedFrontJob = (job = {}) => {
    const orderId = Number(job.orderId);
    if (!Number.isFinite(orderId) || orderId <= 1) return null;
    return jobsByOrderId.get(String(orderId - 1)) || null;
  };

  const shipAddressCompareKey = (addr = {}) => {
    const a = normalizeOneTimeAddress(addr);
    const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
    return [norm(a.street1), norm(a.street2), norm(a.city), norm(a.state), norm(a.zip)].join("|");
  };

  const getOrderShipAddressFromJob = (job = {}) => {
    // Back rows often share the front order's ship address; prefer the paired front row.
    if (isBackProductJob(job)) {
      const frontJob = getPairedFrontJob(job);
      const frontAddr = frontJob ? orderShipAddressFromJobRow(frontJob) : null;
      if (frontAddr) return frontAddr;
    }
    return orderShipAddressFromJobRow(job);
  };

  const getStoredShipAddressForSelection = () => {
    const selectedJobs = jobs.filter((j) => selected.includes(j.orderId.toString()));
    const labeled = selectedJobs
      .map((job) => ({
        job,
        address: getOrderShipAddressFromJob(job),
      }))
      .filter((x) => x.address);

    if (labeled.length === 0) return null;

    const unique = [];
    for (const item of labeled) {
      const key = shipAddressCompareKey(item.address);
      if (!unique.some((u) => shipAddressCompareKey(u.address) === key)) {
        unique.push(item);
      }
    }

    if (unique.length === 1) {
      return { conflict: false, value: unique[0].address, options: null };
    }

    return {
      conflict: true,
      value: null,
      options: unique.map(({ job, address }) => ({
        orderId: String(job.orderId),
        product: String(job.Product || job.product || "").trim(),
        address,
      })),
    };
  };

  const beginRatesFlowWithAddressChoice = () => {
    const flat = buildShipmentPackages(boxCounts, customBoxes, boxWeights);
    if (flat.length === 0) {
      alert("Add at least one box.");
      return;
    }
    setShowAddressChoiceModal(true);
  };

  const proceedToRatesWithAddress = async (
    overrideAddress = null,
    useOrderAddress = false,
    orderAddressOverride = null
  ) => {
    const flat = buildShipmentPackages(boxCounts, customBoxes, boxWeights);
    if (flat.length === 0) {
      alert("Add at least one box.");
      return;
    }
    let effectiveOverride = overrideAddress || null;
    if (overrideAddress) {
      forceDirectoryShipRef.current = false;
    } else if (useOrderAddress) {
      forceDirectoryShipRef.current = false;
      const stored = getStoredShipAddressForSelection();
      effectiveOverride = orderAddressOverride || stored?.value || null;
    } else {
      forceDirectoryShipRef.current = true;
      effectiveOverride = null;
    }
    setOneTimeShipAddress(effectiveOverride || null);
    setShowAddressChoiceModal(false);
    setShowOneTimeAddressModal(false);
    setShowRateModal(true);
    setRatesLoading(true);
    setShippingOptions([]);
    try {
      await fetchRates(flat, effectiveOverride || null);
    } finally {
      setRatesLoading(false);
    }
  };

  const handleOneTimeAddressInputChange = (e) => {
    const { name, value } = e.target;
    setOneTimeAddressForm((prev) => ({ ...prev, [name]: value }));
  };

  /** @param {boolean} createInvoice - false = Ship (UPS, no QBO invoice); true = Ship & bill */
  const openShipBoxModal = (createInvoice, invoiceEarly = false) => {
    if (selected.length === 0) {
      alert("Select at least one job to ship.");
      return;
    }
    const sj = jobs.filter((j) => selected.includes(j.orderId.toString()));
    if ((createInvoice || invoiceEarly) && sj.some((j) => invoicedEarlyLabel(j))) {
      alert(
        "These jobs were already invoiced early. Use the UPS ship-only button so the customer isn't billed twice."
      );
      return;
    }
    invoiceEarlyRef.current = Boolean(invoiceEarly);
    const anyShopify = sj.some(isShopifyJob);
    const allShopify = sj.length > 0 && sj.every(isShopifyJob);
    if (anyShopify && !allShopify) {
      alert(
        "Cannot mix Shopify retail jobs with wholesale jobs in one shipment. Ship them separately."
      );
      return;
    }
    if (anyShopify) {
      const sids = getShopifyIdsForSelection(selected, jobs);
      if (sids.length !== 1) {
        alert(
          "Select rows from exactly one Shopify order (they must share the same Shopify Order ID)."
        );
        return;
      }
    }
    upsFlowCreateInvoiceRef.current = Boolean(createInvoice);
    forceDirectoryShipRef.current = false;
    setBoxCounts(initialBoxCounts());
    setBoxWeights(initialBoxWeights());
    setCustomBoxes([]);
    setShowCustomBoxModal(false);
    setCustomBoxForm({ L: "", W: "", H: "", weight: "" });
    setBoxSuggestion(null);
    setShippingOptions([]);
    setShowRateModal(false);
    setShowAddressChoiceModal(false);
    setShowOneTimeAddressModal(false);
    setOneTimeShipAddress(null);
    setOneTimeAddressForm({
      companyName: "",
      contactName: "",
      phone: "",
      street1: "",
      street2: "",
      city: "",
      state: "",
      zip: "",
    });
    setShowBoxModal(true);
    const pieces = buildShipmentPieces(sj);
    fetchBoxSuggestion(pieces);
  };

  const onContinueToRates = async () => {
    beginRatesFlowWithAddressChoice();
  };

  const onShipWithSelectedRate = async (opt) => {
    const flat = buildShipmentPackages(boxCounts, customBoxes, boxWeights);
    if (flat.length === 0) {
      alert("No packages.");
      return;
    }
    const summary = summaryForShipmentApi(
      buildBoxesSummary(boxCounts, customBoxes, boxWeights)
    );
    const pieces = buildShipmentPieces(
      jobs.filter((j) => selected.includes(j.orderId.toString()))
    );
    const skipInv = selectionIncludesShopify
      ? true
      : !upsFlowCreateInvoiceRef.current;
    let shipToOverride = oneTimeShipAddress ? { ...oneTimeShipAddress } : null;
    if (!shipToOverride && !forceDirectoryShipRef.current) {
      const stored = getStoredShipAddressForSelection();
      shipToOverride = stored?.value || null;
    }
    const shipToApi = shipToOverride ? toShipToOverrideApiPayload(shipToOverride) : null;
    const isManualRate =
      SKIP_UPS ||
      !opt ||
      opt.method === "Manual Shipping" ||
      opt.rate === "N/A" ||
      !opt.code;

    const packingFields = { pieces };
    const labelFields = {
      ...(forceDirectoryShipRef.current ? { use_directory_address: true } : {}),
    };

    if (invoiceEarlyRef.current) {
      if (isManualRate) {
        alert("Pick a UPS rate so the shipping cost can go on the early invoice.");
        return;
      }
      await runShipmentCore({
        order_ids: selected,
        shipped_quantities: Object.fromEntries(
          jobs
            .filter((j) => selected.includes(j.orderId.toString()))
            .map((j) => [j.orderId, j.shipQty])
        ),
        packages: flat,
        boxes_summary: summary,
        boxes: summary,
        service_code: String(opt.code || ""),
        shipping_method: upsShippingMethodLabelForInvoice(opt),
        ups_purchased_rate: parseUpsRateNumber(opt.rate),
        skip_ups: true,
        skip_invoice: false,
        invoice_early: true,
        qboEnv: "production",
        ...packingFields,
        ...labelFields,
        ...(shipToApi ? { ship_to_override: shipToApi } : {}),
      });
      return;
    }

    if (isManualRate) {
      await runShipmentCore({
        order_ids: selected,
        shipped_quantities: Object.fromEntries(
          jobs
            .filter((j) => selected.includes(j.orderId.toString()))
            .map((j) => [j.orderId, j.shipQty])
        ),
        packages: [],
        boxes_summary: summary,
        boxes: summary,
        shipping_method: "Manual Shipping",
        skip_ups: true,
        ups_purchased_rate: 0,
        skip_invoice: skipInv,
        qboEnv: "production",
        ...packingFields,
        ...labelFields,
        ...(shipToApi ? { ship_to_override: shipToApi } : {}),
      });
      return;
    }

    const rateNum = parseUpsRateNumber(opt.rate);
    await runShipmentCore({
      order_ids: selected,
      shipped_quantities: Object.fromEntries(
        jobs
          .filter((j) => selected.includes(j.orderId.toString()))
          .map((j) => [j.orderId, j.shipQty])
      ),
      packages: flat,
      boxes_summary: summary,
      boxes: summary,
      service_code: String(opt.code || ""),
      shipping_method: upsShippingMethodLabelForInvoice(opt),
      ups_purchased_rate: rateNum,
      skip_ups: false,
      skip_invoice: skipInv,
      qboEnv: "production",
      ...packingFields,
      ...labelFields,
      ...(shipToApi ? { ship_to_override: shipToApi } : {}),
    });
  };

  const storedShipForModal = getStoredShipAddressForSelection();
  const sheetPoNumber = poNumbersFromJobs(selectedJobsForShip);
  const shipAddressConflictOptions = storedShipForModal?.options || null;
  const hasShipAddressConflict = Boolean(shipAddressConflictOptions?.length);
  const hasOrderShipOnFile = Boolean(
    storedShipForModal?.value || shipAddressConflictOptions?.length
  );

  const formatShipAddressLines = (addr = {}) => {
    const lines = [];
    const company = String(addr.companyName || "").trim();
    const contact = String(addr.contactName || "").trim();
    if (company) lines.push(company);
    if (contact) lines.push(contact);
    if (addr.street1) lines.push(addr.street1);
    if (addr.street2) lines.push(addr.street2);
    const cityLine = [addr.city, addr.state, addr.zip].filter(Boolean).join(", ");
    if (cityLine) lines.push(cityLine);
    return lines;
  };

  const earliestDueSelected = getEarliestDueDate(selected, jobs);
  const hardSoftSummarySelected = hardSoftSummaryForSelection(selected, jobs);

  const shipModalFooterBtn = {
    minWidth: 88,
    minHeight: 44,
    padding: "0 14px",
    borderRadius: 8,
    border: "1px solid #90a4ae",
    background: "#fff",
    cursor: "pointer",
    fontWeight: 600,
    fontSize: 14,
    boxSizing: "border-box",
  };

  return (
    <div style={{ padding: "2rem" }}>
      {/* 🔴 Error banner (copyable) */}
      {errorInfo && (
        <div
          style={{
            position: "fixed",
            left: 12,
            right: 12,
            bottom: 12,
            background: "#ffe9e9",
            border: "1px solid #d33",
            borderRadius: 8,
            padding: 12,
            zIndex: 10000,
            boxShadow: "0 6px 18px rgba(0,0,0,0.15)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <strong style={{ color: "#900" }}>Error details</strong>
            <div>
              <button
                onClick={() => navigator.clipboard && navigator.clipboard.writeText(errorInfo.text)}
                style={{ marginRight: 8 }}
              >
                Copy
              </button>
              <button onClick={() => setErrorInfo(null)}>Dismiss</button>
            </div>
          </div>
          <textarea
            readOnly
            value={errorInfo.text}
            style={{ width: "100%", height: 140, fontFamily: "monospace", fontSize: 12 }}
          />
        </div>
      )}

      {/* 🌕 Page Overlay for initial loads */}
      {isPageOverlay && (
        <div style={{
          position: "fixed",
          top: 0, left: 0,
          width: "100vw", height: "100vh",
          backgroundColor: "rgba(255, 247, 194, 0.65)", // transparent yellow
          zIndex: 9998,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          fontSize: "1.25rem",
          fontWeight: "bold"
        }}>
          {pageOverlayText || "Loading…"}
        </div>
      )}

      {/* 🚚 Shipping Overlay */}
      {isShippingOverlay && (
        <div style={{
          position: "fixed",
          top: 0, left: 0,
          width: "100vw", height: "100vh",
          backgroundColor: "rgba(255, 247, 194, 0.85)",
          zIndex: 10010,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          fontSize: "1.5rem",
          fontWeight: "bold"
        }}>
          {shippingStage || "Processing..."}
        </div>
      )}

      {/* ✅ Success Overlay */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: "0.75rem",
        }}
      >
        <h2 style={{ margin: 0 }}>📦 Ship Jobs</h2>
        <button
          type="button"
          onClick={() => navigate("/shipments")}
          style={{
            padding: "0.45rem 0.9rem",
            fontSize: "0.9rem",
            fontWeight: 600,
            cursor: "pointer",
            borderRadius: 8,
            border: "1px solid #64748b",
            background: "#fff",
            color: "#334155",
          }}
        >
          Shipping History
        </button>
      </div>
      <input
        list="company-options"
        placeholder="Start typing a company..."
        value={companyInput}
        onChange={handleSelectCompany}
        style={{ fontSize: "1rem", padding: "0.5rem", width: "300px", marginBottom: "1rem" }}
      />
      <datalist id="company-options">
        {allCompanies.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div style={{ marginBottom: "1.75rem" }}>
        <div style={{ fontSize: "0.95rem", fontWeight: 700, marginBottom: "0.5rem", color: "#374151" }}>
          Outstanding jobs (through next 6 weeks)
        </div>
        {productionQueueLoading && productionQueue.length === 0 ? (
          <div style={{ fontSize: "0.9rem", color: "#6b7280" }}>Loading queue…</div>
        ) : productionQueue.length === 0 ? (
          <div style={{ fontSize: "0.9rem", color: "#6b7280" }}>No outstanding jobs due in the next 6 weeks.</div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              gap: 12,
            }}
          >
            {productionQueue.map((row, idx) => {
              const company = row["Company Name"] || "";
              const oid = row.orderId || row["Order #"] || "";
              const dueStyle = queueCardDueStyle(row["Due Date"]);
              const stageLabel = String(row["Stage"] || "").trim() || "—";
              const qtyTotal = parseQtyNumber(row.Quantity ?? row.quantity, 0);
              const left = remainingToShip(row);
              const shippedAlready = Math.max(0, qtyTotal - left);
              const onCardActivate = () => openCompanyInShip(company);
              return (
                <div
                  key={`${company}-${oid}-${idx}`}
                  role="button"
                  tabIndex={0}
                  onClick={onCardActivate}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onCardActivate();
                    }
                  }}
                  style={{
                    borderRadius: 10,
                    padding: 10,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
                    ...dueStyle,
                  }}
                >
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <div
                      style={{
                        width: 56,
                        height: 56,
                        flexShrink: 0,
                        borderRadius: 6,
                        overflow: "hidden",
                        border: "1px solid rgba(0,0,0,0.08)",
                        background: "#fff",
                      }}
                    >
                      {row.image ? (
                        <img
                          src={row.image}
                          alt=""
                          loading="lazy"
                          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                        />
                      ) : (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            display: "grid",
                            placeItems: "center",
                            fontSize: 10,
                            color: "#9ca3af",
                          }}
                        >
                          No preview
                        </div>
                      )}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: "0.95rem",
                          lineHeight: 1.25,
                          wordBreak: "break-word",
                        }}
                      >
                        {company}
                      </div>
                      <div style={{ fontSize: "0.8rem", color: "#4b5563", marginTop: 4 }}>
                        Order #{oid}
                      </div>
                      <div style={{ fontSize: "0.8rem", marginTop: 4 }}>
                        <span
                          style={{
                            display: "inline-block",
                            padding: "2px 8px",
                            borderRadius: 999,
                            background: "rgba(0,0,0,0.06)",
                            fontWeight: 600,
                            fontSize: "0.72rem",
                            textTransform: "uppercase",
                            letterSpacing: "0.02em",
                          }}
                        >
                          {stageLabel}
                        </span>
                      </div>
                      {shippedAlready > 0 && left > 0 && (
                        <div
                          style={{
                            marginTop: 6,
                            fontSize: "0.78rem",
                            fontWeight: 700,
                            color: "#b45309",
                          }}
                        >
                          {left} left to ship
                          <span style={{ fontWeight: 500, color: "#92400e" }}>
                            {` (${shippedAlready} of ${qtyTotal} shipped)`}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 6,
                      fontSize: "0.78rem",
                      color: "#374151",
                      borderTop: "1px solid rgba(0,0,0,0.06)",
                      paddingTop: 8,
                    }}
                  >
                    <div>
                      <div style={{ color: "#9ca3af", fontWeight: 600 }}>Due</div>
                      <div style={{ fontWeight: 600 }}>{formatDateMMDD(row["Due Date"]) || "—"}</div>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ color: "#9ca3af", fontWeight: 600 }}>Design</div>
                      <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={row["Design"]}>
                        {row["Design"] || "—"}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {jobs.length > 0 && (
        <button
          onClick={handleSelectAll}
          style={{
            fontSize: "1rem",
            padding: "0.5rem 1rem",
            marginBottom: "1rem",
            backgroundColor: "#4CAF50",
            color: "#fff",
            border: "none",
            borderRadius: "4px",
            cursor: "pointer",
            fontWeight: "bold"
          }}
        >
          Select All
        </button>
      )}

      {jobs.length > 0 && (
        <div style={{ display: "flex", fontWeight: "bold", padding: "0.5rem 1rem", borderBottom: "2px solid #333", marginBottom: "0.5rem", marginTop: "1rem", fontSize: "0.85rem" }}>
          <div style={{ width: 60 }}></div>
          <div style={{ width: 60, textAlign: "center" }}>#</div>
          <div style={{ width: 80, textAlign: "center" }}>Date</div>
          <div style={{ width: 200, textAlign: "center" }}>Design</div>
          <div style={{ width: 100, textAlign: "center" }}>Ship qty</div>
          <div style={{ width: 120, textAlign: "center" }}>Product</div>
          <div style={{ width: 120, textAlign: "center" }}>Stage</div>
          <div style={{ width: 80, textAlign: "center" }}>Price</div>
          <div style={{ width: 128, textAlign: "center" }}>Due / H·S</div>
        </div>
      )}

      {jobs.map((job) => {
        const left = remainingToShip(job);
        const qtyTotal = parseQtyNumber(job.Quantity ?? job.quantity, 0);
        const shippedAlready = Math.max(0, qtyTotal - left);
        const selectedRow = selected.includes(job.orderId.toString());
        return (
        <div
          key={job.orderId}
          ref={el => { if (el) jobRefs.current[job.orderId] = el; }}
          onClick={() => toggleSelect(job.orderId)}
          style={{
            display: "flex",
            alignItems: "center",
            border: "1px solid #ccc",
            padding: "0.5rem 1rem",
            marginBottom: "0.3rem",
            borderRadius: "6px",
            backgroundColor: selectedRow ? "#4CAF50" : "#fff",
            color: selectedRow ? "#fff" : "#000",
            cursor: "pointer"
          }}
        >
          <div style={{ width: 60 }}>{job.image && <img loading="lazy" src={job.image} alt="Preview" style={{ width: "50px", height: "50px", objectFit: "cover", borderRadius: "4px", border: "1px solid #999" }} />}</div>
          <div style={{ width: 60, textAlign: "center" }}>{job.orderId}</div>
          <div style={{ width: 80, textAlign: "center" }}>{formatDateMMDD(job["Date"])}</div>
          <div style={{ width: 200, textAlign: "center" }}>{job["Design"]}</div>
          <div style={{ width: 100, textAlign: "center" }}>
            <input
              type="number"
              value={job.shipQty ?? left ?? job["Quantity"] ?? 0}
              min="1"
              max={left > 0 ? left : undefined}
              style={{ width: "50px" }}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const value = parseInt(e.target.value);
                setJobs((prev) =>
                  prev.map((j) =>
                    j.orderId === job.orderId ? { ...j, shipQty: value } : j
                  )
                );
              }}
            />
            {shippedAlready > 0 && left > 0 && (
              <div
                style={{
                  fontSize: "0.7rem",
                  marginTop: 2,
                  fontWeight: 700,
                  color: selectedRow ? "#fff7d6" : "#b45309",
                }}
              >
                {left} left
              </div>
            )}
          </div>
          <div style={{ width: 120, textAlign: "center" }}>
            {job["Product"]}
            {invoicedEarlyLabel(job) && (
              <div
                title="Invoiced early: the customer has been billed, ship with the UPS button only"
                style={{
                  marginTop: 3,
                  fontSize: "0.68rem",
                  fontWeight: 700,
                  padding: "1px 6px",
                  borderRadius: 8,
                  display: "inline-block",
                  background: "#fbf1d6",
                  color: "#6b4e00",
                  border: "1px solid #b8860b",
                }}
              >
                Invoiced early {invoicedEarlyLabel(job)}
              </div>
            )}
          </div>
          <div style={{ width: 120, textAlign: "center" }}>{job["Stage"]}</div>
          <div style={{ width: 80, textAlign: "center" }}>${job["Price"]}</div>
          <div style={{ width: 128, textAlign: "center", fontSize: "0.8rem", lineHeight: 1.25 }}>
            <div>{formatDateMMDD(job["Due Date"])}</div>
            <div style={{ fontSize: "0.72rem", opacity: 0.92 }}>
              {formatHardSoftType(job["Hard Date/Soft Date"] ?? job["Hard/Soft"]) || "—"}
            </div>
          </div>
        </div>
        );
      })}

      {selected.length > 0 && (
        <div style={{ marginTop: "2rem", display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
          {/** Icon-only actions; title/aria-label describe behavior. */}
          <button
            type="button"
            onClick={() => openShipBoxModal(false)}
            disabled={isShippingOverlay || loading}
            aria-label={
              selectionIncludesShopify
                ? "Ship Shopify order with UPS: labels, then tracking in Shopify (no QuickBooks)"
                : "Ship with UPS: labels and packing slip, no QuickBooks invoice"
            }
            title={
              selectionIncludesShopify
                ? "Ship Shopify order with UPS: labels, then tracking in Shopify (no QuickBooks)"
                : "Ship with UPS: labels and packing slip, no QuickBooks invoice"
            }
            style={{
              width: 112,
              height: 112,
              borderRadius: 14,
              border: "2px solid #1565c0",
              background: "linear-gradient(180deg, #fafafa 0%, #eceff1 100%)",
              boxShadow: "0 4px 14px rgba(21,101,192,0.2)",
              cursor: (isShippingOverlay || loading) ? "not-allowed" : "pointer",
              opacity: (isShippingOverlay || loading) ? 0.55 : 1,
              padding: 8,
              boxSizing: "border-box",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <img
              src={SHIP_ICON_SHIP_ONLY}
              alt=""
              draggable={false}
              style={{ width: 88, height: 88, objectFit: "contain", pointerEvents: "none", userSelect: "none" }}
            />
          </button>
          {!selectionIncludesShopify && !selectionInvoicedEarly && (
            <button
              type="button"
              onClick={() => openShipBoxModal(true)}
              disabled={isShippingOverlay || loading}
              aria-label="Ship with UPS and bill in QuickBooks"
              title="Ship with UPS and bill in QuickBooks"
              style={{
                width: 112,
                height: 112,
                borderRadius: 14,
                border: "2px solid #2e7d32",
                background: "linear-gradient(180deg, #fafafa 0%, #e8f5e9 100%)",
                boxShadow: "0 4px 14px rgba(46,125,50,0.22)",
                cursor: (isShippingOverlay || loading) ? "not-allowed" : "pointer",
                opacity: (isShippingOverlay || loading) ? 0.55 : 1,
                padding: 8,
                boxSizing: "border-box",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <img
                src={SHIP_ICON_SHIP_AND_BILL}
                alt=""
                draggable={false}
                style={{ width: 88, height: 88, objectFit: "contain", pointerEvents: "none", userSelect: "none" }}
              />
            </button>
          )}
          {!selectionIncludesShopify && !selectionInvoicedEarly && (
            <button
              type="button"
              onClick={() => openShipBoxModal(true, true)}
              disabled={isShippingOverlay || loading}
              aria-label="Invoice Early: quote UPS shipping and create the QuickBooks invoice, no label, nothing marked shipped"
              title="Invoice Early: quote UPS shipping and create the QuickBooks invoice, no label, nothing marked shipped"
              style={{
                width: 112,
                height: 112,
                borderRadius: 14,
                border: "2px solid #b8860b",
                background: "linear-gradient(180deg, #fffdf5 0%, #fbf1d6 100%)",
                boxShadow: "0 4px 14px rgba(184,134,11,0.22)",
                cursor: (isShippingOverlay || loading) ? "not-allowed" : "pointer",
                opacity: (isShippingOverlay || loading) ? 0.55 : 1,
                padding: 8,
                boxSizing: "border-box",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                color: "#6b4e00",
                fontWeight: 800,
                fontSize: "0.95rem",
                lineHeight: 1.1,
                textAlign: "center",
              }}
            >
              <span aria-hidden="true" style={{ fontSize: "2rem", lineHeight: 1 }}>🧾</span>
              <span>Invoice<br />Early</span>
            </button>
          )}
          {selectionInvoicedEarly && (
            <div style={{ fontSize: "0.85rem", color: "#6b4e00", maxWidth: 260, lineHeight: 1.3 }}>
              Already invoiced early. Ship with the UPS button only, so the customer isn&apos;t billed twice.
            </div>
          )}
          {!selectionIncludesShopify && !selectionInvoicedEarly && (
            <button
              type="button"
              onClick={handleBillOnly}
              disabled={isShippingOverlay || loading}
              aria-label="Bill only in QuickBooks: invoice and packing slip, no UPS"
              title="Bill only in QuickBooks: invoice and packing slip, no UPS"
              style={{
                width: 112,
                height: 112,
                borderRadius: 14,
                border: "2px solid #78909c",
                background: "linear-gradient(180deg, #fff 0%, #eceff1 100%)",
                boxShadow: "0 2px 10px rgba(0,0,0,0.08)",
                cursor: (isShippingOverlay || loading) ? "not-allowed" : "pointer",
                opacity: (isShippingOverlay || loading) ? 0.55 : 1,
                padding: 8,
                boxSizing: "border-box",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <img
                src={SHIP_ICON_BILL_ONLY}
                alt=""
                draggable={false}
                style={{ width: 88, height: 88, objectFit: "contain", pointerEvents: "none", userSelect: "none" }}
              />
            </button>
          )}
          {selectionIncludesShopify && (
            <>
              <button
                type="button"
                onClick={handleMarkAsShipped}
                disabled={isShippingOverlay || loading}
                aria-label="Mark as Shipped: update shipped quantity on the production sheet only"
                title="Mark as Shipped: update shipped quantity on the production sheet only"
                style={{
                  minHeight: 44,
                  padding: "10px 18px",
                  borderRadius: 10,
                  border: "2px solid #1565c0",
                  background: "linear-gradient(180deg, #fafafa 0%, #e3f2fd 100%)",
                  color: "#0d47a1",
                  fontWeight: 700,
                  fontSize: 15,
                  cursor: (isShippingOverlay || loading) ? "not-allowed" : "pointer",
                  opacity: (isShippingOverlay || loading) ? 0.55 : 1,
                }}
              >
                Mark as Shipped
              </button>
              <span style={{ fontSize: 13, color: "#1565c0", maxWidth: 420, lineHeight: 1.35 }}>
                Ship in Shopify admin, then use <strong>Mark as Shipped</strong> to update the sheet. Or use the UPS button here for labels through your UPS account.
              </span>
            </>
          )}
        </div>
      )}

      {showBoxModal && (
        <div
          className="ms-dialog-overlay ms-dialog-overlay--roomy"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            zIndex: 10001,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "12px",
            boxSizing: "border-box",
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ship-box-modal-title"
        >
          <div
            style={{
              background: "#fafafa",
              borderRadius: 14,
              width: "min(620px, 100%)",
              maxHeight: "92vh",
              padding: "14px 16px 12px",
              boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxSizing: "border-box",
              border: "1px solid #e0e0e0",
            }}
          >
            <h3 id="ship-box-modal-title" style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 700, color: "#1a237e", flexShrink: 0 }}>
              Select boxes
            </h3>
            <p style={{ margin: "0 0 10px", fontSize: 12, color: "#1565c0", flexShrink: 0 }}>
              Tap a square to add one · adjust qty below · due {earliestDueSelected ? formatDateMMDD(earliestDueSelected) : "—"}
              {hardSoftSummarySelected ? (
                <> · <strong>{hardSoftSummarySelected}</strong></>
              ) : null}
            </p>
            <div style={{ flex: "1 1 auto", minHeight: 0, overflow: "auto" }}>
            {shipmentPieces.length > 0 && (
              <div
                style={{
                  marginBottom: 10,
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "#fff",
                  border: "1px solid #e0e0e0",
                  fontSize: 11,
                  color: "#37474f",
                  lineHeight: 1.35,
                  maxHeight: 72,
                  overflow: "auto",
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 4, color: "#455a64" }}>
                  Shipping {shipmentPieces.reduce((s, p) => s + p.qty, 0)} piece
                  {shipmentPieces.reduce((s, p) => s + p.qty, 0) === 1 ? "" : "s"}
                </div>
                {shipmentPieces.map((p) => (
                  <div key={p.order_id}>
                    {p.qty}× {p.product_norm}
                    {p.design ? ` — ${p.design}` : ""}
                  </div>
                ))}
              </div>
            )}
            {(boxSuggestionLoading || boxSuggestion) && (
              <div
                style={{
                  marginBottom: 10,
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid #a5d6a7",
                  background: "#e8f5e9",
                  fontSize: 12,
                  color: "#1b5e20",
                  lineHeight: 1.4,
                }}
              >
                {boxSuggestionLoading && <div>Checking optional box suggestion…</div>}
                {!boxSuggestionLoading && boxSuggestion && (
                  <>
                    <div style={{ fontWeight: 700, marginBottom: 4 }}>
                      Optional suggestion
                      {boxSuggestion.confidence && boxSuggestion.confidence !== "none"
                        ? ` (${boxSuggestion.confidence})`
                        : ""}
                      : {formatSuggestionSummary(boxSuggestion)}
                    </div>
                    <div style={{ color: "#33691e", marginBottom: 8 }}>
                      {boxSuggestion.reason || ""}
                      {" "}Pick boxes yourself anytime — nothing is applied unless you tap Apply.
                    </div>
                    {formatPackPlan(boxSuggestion) && (
                      <div style={{ color: "#1b5e20", marginBottom: 8, fontSize: 11 }}>
                        Pack: {formatPackPlan(boxSuggestion)}
                      </div>
                    )}
                    {((boxSuggestion.boxes_summary || []).length > 0 ||
                      Object.values(boxSuggestion.box_counts || {}).some((n) => Number(n) > 0)) && (
                      <button
                        type="button"
                        onClick={applyBoxSuggestion}
                        style={{
                          ...shipModalFooterBtn,
                          background: "#2e7d32",
                          color: "#fff",
                          borderColor: "#1b5e20",
                          fontSize: 12,
                          minWidth: 120,
                        }}
                      >
                        Apply suggestion
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {selectionIncludesShopify && (
              <div
                style={{
                  marginBottom: 10,
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid #90caf9",
                  background: "#e3f2fd",
                  fontSize: 12,
                  color: "#0d47a1",
                  lineHeight: 1.4,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 4 }}>Live Shopify checkout shipping</div>
                {shopifyLiveLoading && <div>Loading current shipping from Shopify…</div>}
                {shopifyLiveError && (
                  <div style={{ color: "#b71c1c" }}>
                    Could not load Shopify order: {shopifyLiveError}
                  </div>
                )}
                {!shopifyLiveLoading &&
                  !shopifyLiveError &&
                  Array.isArray(shopifyLiveOrder?.shipping_lines) &&
                  shopifyLiveOrder.shipping_lines.length > 0 &&
                  shopifyLiveOrder.shipping_lines.map((sl, i) => (
                    <div key={i}>
                      {(sl.title || sl.source || "Shipping").trim()}
                      {sl.price != null && sl.price !== ""
                        ? ` — ${typeof sl.price === "string" ? sl.price : `$${Number(sl.price).toFixed(2)}`}`
                        : ""}
                    </div>
                  ))}
                {!shopifyLiveLoading &&
                  !shopifyLiveError &&
                  (!shopifyLiveOrder?.shipping_lines ||
                    shopifyLiveOrder.shipping_lines.length === 0) && (
                  <div>No shipping lines on the Shopify order (verify Admin API credentials).</div>
                )}
              </div>
            )}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(92px, 1fr))",
                gap: 8,
                width: "100%",
              }}
            >
              {SHIP_BOX_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => bumpBoxCount(p.id, 1)}
                  style={{
                    aspectRatio: "1",
                    width: "100%",
                    margin: 0,
                    borderRadius: 10,
                    border: "2px solid #b0bec5",
                    background: "linear-gradient(180deg, #fff 0%, #eceff1 100%)",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 4,
                    boxSizing: "border-box",
                    boxShadow: "inset 0 1px 0 #fff",
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 800, color: "#263238", lineHeight: 1.1, textAlign: "center" }}>
                    {p.L}×{p.W}×{p.H}
                  </span>
                  <span style={{ fontSize: 10, fontWeight: 600, color: "#546e7a", marginTop: 4 }}>
                    {presetWeight(p.id, boxWeights)} lb
                  </span>
                  {upsDimWeightLb(p.L, p.W, p.H) > presetWeight(p.id, boxWeights) && (
                    <span style={{ fontSize: 9, fontWeight: 700, color: "#c62828", marginTop: 2, textAlign: "center", lineHeight: 1.15 }}>
                      UPS bills {upsDimWeightLb(p.L, p.W, p.H)} lb
                    </span>
                  )}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowCustomBoxModal(true)}
                style={{
                  aspectRatio: "1",
                  width: "100%",
                  margin: 0,
                  borderRadius: 10,
                  border: "2px solid #1565c0",
                  background: "linear-gradient(180deg, #e3f2fd 0%, #bbdefb 100%)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 4,
                  boxSizing: "border-box",
                  boxShadow: "inset 0 1px 0 #fff",
                }}
              >
                <span style={{ fontSize: 11, fontWeight: 800, color: "#0d47a1", lineHeight: 1.1, textAlign: "center" }}>
                  Custom
                </span>
                <span style={{ fontSize: 10, fontWeight: 600, color: "#1565c0", marginTop: 4 }}>
                  L × W × H
                </span>
              </button>
            </div>
            <div
              style={{
                marginTop: 10,
                paddingTop: 8,
                borderTop: "1px solid #cfd8dc",
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, color: "#455a64", marginBottom: 6 }}>Summary</div>
              {!hasAnyBoxesSelected(boxCounts, customBoxes) ? (
                <div style={{ fontSize: 12, color: "#78909c" }}>None selected</div>
              ) : (
                <div style={{ display: "grid", gap: 6 }}>
                  {SHIP_BOX_PRESETS.filter((x) => (boxCounts[x.id] || 0) > 0).map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr auto",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "#37474f" }}>
                        {p.L}×{p.W}×{p.H}{" "}
                        <span style={{ color: "#78909c", fontWeight: 500 }}>× {boxCounts[p.id] || 0}</span>
                        <label style={{ marginLeft: 8, fontWeight: 500, color: "#546e7a" }}>
                          <input
                            type="number"
                            min={0.1}
                            step={0.1}
                            value={presetWeight(p.id, boxWeights)}
                            onChange={(e) => {
                              const n = parseFloat(e.target.value);
                              setBoxWeights((w) => ({
                                ...w,
                                [p.id]: Number.isFinite(n) && n > 0 ? n : p.weight,
                              }));
                            }}
                            style={{ width: 56, height: 28, marginRight: 4, textAlign: "center", borderRadius: 6, border: "1px solid #90a4ae", fontSize: 12 }}
                          />
                          lb
                          {upsDimWeightLb(p.L, p.W, p.H) > presetWeight(p.id, boxWeights)
                            ? ` · UPS bills ${upsDimWeightLb(p.L, p.W, p.H)} lb DIM`
                            : ""}
                        </label>
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <button
                          type="button"
                          aria-label="decrease"
                          onClick={() => bumpBoxCount(p.id, -1)}
                          style={{ width: 36, height: 36, borderRadius: 8, border: "1px solid #90a4ae", background: "#fff", cursor: "pointer", fontSize: 18, lineHeight: 1, padding: 0 }}
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min={0}
                          value={boxCounts[p.id] ?? 0}
                          onChange={(e) => setBoxCountDirect(p.id, e.target.value)}
                          style={{ width: 40, height: 36, textAlign: "center", borderRadius: 8, border: "1px solid #90a4ae", fontSize: 13 }}
                        />
                        <button
                          type="button"
                          aria-label="increase"
                          onClick={() => bumpBoxCount(p.id, 1)}
                          style={{ width: 36, height: 36, borderRadius: 8, border: "1px solid #90a4ae", background: "#fff", cursor: "pointer", fontSize: 18, lineHeight: 1, padding: 0 }}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                  {customBoxes.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr auto",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "#37474f" }}>
                        {c.L}×{c.W}×{c.H}{" "}
                        <span style={{ color: "#78909c", fontWeight: 500 }}>({c.weight} lb) × 1</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removeCustomBox(c.id)}
                        style={{
                          ...shipModalFooterBtn,
                          minWidth: 72,
                          fontSize: 12,
                          color: "#c62828",
                          borderColor: "#e57373",
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12, flexShrink: 0, paddingTop: 4 }}>
              <button type="button" onClick={() => setShowBoxModal(false)} style={shipModalFooterBtn}>Cancel</button>
              <button
                type="button"
                onClick={onContinueToRates}
                style={{
                  ...shipModalFooterBtn,
                  background: "#1565c0",
                  color: "#fff",
                  borderColor: "#0d47a1",
                }}
              >
                Rates →
              </button>
            </div>
          </div>
        </div>
      )}

      {showCustomBoxModal && (
        <div
          className="ms-dialog-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            zIndex: 10002,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 12,
            boxSizing: "border-box",
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ship-custom-box-title"
        >
          <div
            style={{
              background: "#fafafa",
              borderRadius: 14,
              width: "min(400px, 100%)",
              padding: "16px",
              boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
              border: "1px solid #e0e0e0",
              boxSizing: "border-box",
            }}
          >
            <h3 id="ship-custom-box-title" style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 700, color: "#1a237e" }}>
              Custom box
            </h3>
    <p style={{ margin: "0 0 12px", fontSize: 12, color: "#546e7a" }}>
              Enter inside dimensions (inches) and total package weight (lbs).
              UPS uses the longest side as length; fractional inches are rounded up.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "#37474f" }}>
                Length (in)
                <input
                  name="L"
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={customBoxForm.L}
                  onChange={handleCustomBoxFormChange}
                  style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5", fontSize: 14 }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "#37474f" }}>
                Width (in)
                <input
                  name="W"
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={customBoxForm.W}
                  onChange={handleCustomBoxFormChange}
                  style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5", fontSize: 14 }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "#37474f" }}>
                Height (in)
                <input
                  name="H"
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={customBoxForm.H}
                  onChange={handleCustomBoxFormChange}
                  style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5", fontSize: 14 }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "#37474f" }}>
                Weight (lb)
                <input
                  name="weight"
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={customBoxForm.weight}
                  onChange={handleCustomBoxFormChange}
                  style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5", fontSize: 14 }}
                />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
              <button
                type="button"
                onClick={() => {
                  setShowCustomBoxModal(false);
                  setCustomBoxForm({ L: "", W: "", H: "", weight: "" });
                }}
                style={shipModalFooterBtn}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitCustomBox}
                style={{
                  ...shipModalFooterBtn,
                  background: "#1565c0",
                  color: "#fff",
                  borderColor: "#0d47a1",
                }}
              >
                Add box
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddressChoiceModal && (
        <div
          className="ms-dialog-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            zIndex: 10003,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "12px",
            boxSizing: "border-box",
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ship-address-choice-title"
        >
          <div
            style={{
              background: "#fafafa",
              borderRadius: 14,
              width: hasShipAddressConflict ? "min(640px, 100%)" : "min(520px, 100%)",
              padding: "16px",
              boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
              border: "1px solid #e0e0e0",
            }}
          >
            <h3 id="ship-address-choice-title" style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 700, color: "#1a237e" }}>
              {hasOrderShipOnFile ? "Choose shipping address" : "Ship to a different address?"}
            </h3>
            <p style={{ margin: "0 0 14px", fontSize: 14, color: "#37474f", lineHeight: 1.4 }}>
              {hasShipAddressConflict
                ? "Selected orders have different shipping addresses on file. Choose which address to use, enter a different one, or use the company default from Directory."
                : hasOrderShipOnFile
                  ? "This order has a specific shipping address on file. Use that address, enter a different one, or use the company default from Directory."
                  : "Use your default address from Directory, or enter a one-time shipping address for this shipment only."}
            </p>
            {sheetPoNumber ? (
              <div style={{ margin: "0 0 14px", fontSize: 13, color: "#263238" }}>
                <span style={{ fontWeight: 700 }}>PO # </span>
                {sheetPoNumber}
                <span style={{ color: "#607d8b", fontWeight: 400 }}> (from Production Orders)</span>
              </div>
            ) : null}
            {hasShipAddressConflict && shipAddressConflictOptions.map((option) => (
              <div
                key={`${option.orderId}-${shipAddressCompareKey(option.address)}`}
                style={{
                  margin: "0 0 10px",
                  padding: "10px 12px",
                  background: "#fff",
                  border: "1px solid #cfd8dc",
                  borderRadius: 8,
                  fontSize: 13,
                  color: "#263238",
                  lineHeight: 1.45,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 4, color: "#1a237e" }}>
                  Order #{option.orderId}
                  {option.product ? ` — ${option.product}` : ""}
                </div>
                {formatShipAddressLines(option.address).map((line) => (
                  <div key={`${option.orderId}-${line}`}>{line}</div>
                ))}
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                  <button
                    type="button"
                    onClick={() => proceedToRatesWithAddress(null, true, option.address)}
                    style={{
                      ...shipModalFooterBtn,
                      background: "#2e7d32",
                      color: "#fff",
                      borderColor: "#1b5e20",
                    }}
                  >
                    Use this address
                  </button>
                </div>
              </div>
            ))}
            {!hasShipAddressConflict && hasOrderShipOnFile && storedShipForModal?.value && (
              <div
                style={{
                  margin: "0 0 14px",
                  padding: "10px 12px",
                  background: "#e8f5e9",
                  border: "1px solid #a5d6a7",
                  borderRadius: 8,
                  fontSize: 13,
                  color: "#263238",
                  lineHeight: 1.45,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 4, color: "#1b5e20" }}>
                  Order shipping address
                </div>
                {formatShipAddressLines(storedShipForModal.value).map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => {
                  setShowAddressChoiceModal(false);
                  setShowOneTimeAddressModal(false);
                }}
                style={shipModalFooterBtn}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => proceedToRatesWithAddress(null, false)}
                style={shipModalFooterBtn}
              >
                Use company default
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddressChoiceModal(false);
                  setShowOneTimeAddressModal(true);
                }}
                style={{
                  ...shipModalFooterBtn,
                  background: "#1565c0",
                  color: "#fff",
                  borderColor: "#0d47a1",
                }}
              >
                Enter different address
              </button>
              {hasOrderShipOnFile && !hasShipAddressConflict && (
                <button
                  type="button"
                  onClick={() => proceedToRatesWithAddress(null, true)}
                  style={{
                    ...shipModalFooterBtn,
                    background: "#2e7d32",
                    color: "#fff",
                    borderColor: "#1b5e20",
                  }}
                >
                  Use order address
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showOneTimeAddressModal && (
        <div
          className="ms-dialog-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            zIndex: 10004,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "12px",
            boxSizing: "border-box",
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ship-one-time-address-title"
        >
          <div
            style={{
              background: "#fafafa",
              borderRadius: 14,
              width: "min(620px, 100%)",
              maxHeight: "min(92vh, 740px)",
              padding: "14px 16px 12px",
              boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
              border: "1px solid #e0e0e0",
              overflow: "auto",
            }}
          >
            <h3 id="ship-one-time-address-title" style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 700, color: "#1a237e" }}>
              One-time shipping address
            </h3>
            <p style={{ margin: "0 0 10px", fontSize: 12, color: "#546e7a" }}>
              This address is used for this shipment only and is not saved.
            </p>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 8,
              }}
            >
              <input name="companyName" value={oneTimeAddressForm.companyName} onChange={handleOneTimeAddressInputChange} placeholder="Company Name (optional)" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="contactName" value={oneTimeAddressForm.contactName} onChange={handleOneTimeAddressInputChange} placeholder="Contact Name (optional)" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="phone" value={oneTimeAddressForm.phone} onChange={handleOneTimeAddressInputChange} placeholder="Phone (optional)" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <div />
              <input name="street1" value={oneTimeAddressForm.street1} onChange={handleOneTimeAddressInputChange} placeholder="Street Address 1 *" style={{ gridColumn: "1 / span 2", padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="street2" value={oneTimeAddressForm.street2} onChange={handleOneTimeAddressInputChange} placeholder="Street Address 2" style={{ gridColumn: "1 / span 2", padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="city" value={oneTimeAddressForm.city} onChange={handleOneTimeAddressInputChange} placeholder="City *" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="state" value={oneTimeAddressForm.state} onChange={handleOneTimeAddressInputChange} placeholder="State (2-letter) *" maxLength={2} style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5", textTransform: "uppercase" }} />
              <input name="zip" value={oneTimeAddressForm.zip} onChange={handleOneTimeAddressInputChange} placeholder="ZIP (5-digit) *" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button
                type="button"
                onClick={() => {
                  setShowOneTimeAddressModal(false);
                  setShowAddressChoiceModal(true);
                }}
                style={shipModalFooterBtn}
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => {
                  const checked = validateOneTimeAddress(oneTimeAddressForm);
                  if (!checked.ok) {
                    alert(checked.message);
                    return;
                  }
                  proceedToRatesWithAddress(checked.value);
                }}
                style={{
                  ...shipModalFooterBtn,
                  background: "#1565c0",
                  color: "#fff",
                  borderColor: "#0d47a1",
                }}
              >
                Continue to rates
              </button>
            </div>
          </div>
        </div>
      )}

      {showRateModal && (
        <div
          className="ms-dialog-overlay ms-dialog-overlay--roomy"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            zIndex: 10002,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "12px",
            boxSizing: "border-box",
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ship-rate-modal-title"
        >
          <div
            style={{
              background: "#fafafa",
              borderRadius: 14,
              width: "min(720px, 100%)",
              maxHeight: "92vh",
              padding: "14px 16px 12px",
              boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxSizing: "border-box",
              border: "1px solid #e0e0e0",
            }}
          >
            <h3 id="ship-rate-modal-title" style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 700, color: "#1a237e" }}>
              Choose UPS rate
            </h3>
            <p style={{ margin: "0 0 8px", fontSize: 11, color: "#374151", lineHeight: 1.4 }}>
              <span
                title="Early vs due"
                style={{
                  display: "inline-block",
                  padding: "2px 8px",
                  borderRadius: 6,
                  background: "rgba(46, 204, 113, 0.16)",
                  border: "2px solid #2ecc71",
                  marginRight: 6,
                }}
              >
                early
              </span>
              <span
                title="On due date"
                style={{
                  display: "inline-block",
                  padding: "2px 8px",
                  borderRadius: 6,
                  background: "rgba(243, 156, 18, 0.2)",
                  border: "2px solid #f39c12",
                  margin: "0 6px",
                }}
              >
                on-time
              </span>
              <span
                title="After due"
                style={{
                  display: "inline-block",
                  padding: "2px 8px",
                  borderRadius: 6,
                  background: "rgba(231, 76, 60, 0.22)",
                  border: "2px solid #e74c3c",
                }}
              >
                late
              </span>
              {" · "}Due <strong>{earliestDueSelected ? formatDateMMDD(earliestDueSelected) : "—"}</strong>
              {hardSoftSummarySelected ? (
                <> · <strong>{hardSoftSummarySelected}</strong></>
              ) : null}
            </p>
            {(() => {
              const rows = buildBoxesSummary(boxCounts, customBoxes, boxWeights);
              if (!rows.length) return null;
              const billedFromUps = shippingOptions
                .map((o) => Number(o.billed_weight))
                .find((n) => Number.isFinite(n) && n > 0);
              const pkgCount = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
              return (
                <p style={{ margin: "0 0 8px", fontSize: 12, color: "#37474f", lineHeight: 1.35 }}>
                  Rating <strong>{pkgCount}</strong> package{pkgCount === 1 ? "" : "s"}:{" "}
                  {rows
                    .map((r) => {
                      const dim = upsDimWeightLb(r.L, r.W, r.H);
                      const billed = upsBilledWeightLb(r.L, r.W, r.H, r.weight);
                      return `${r.qty}× ${r.L}×${r.W}×${r.H} (${r.weight} lb${
                        dim > Number(r.weight) ? `, UPS bills ${billed} lb` : ""
                      })`;
                    })
                    .join("; ")}
                  {billedFromUps ? ` · UPS billed weight ${billedFromUps} lb` : ""}
                </p>
              );
            })()}
            {ratesLoading && (
              <div style={{ padding: 24, textAlign: "center", color: "#546e7a", fontWeight: 600 }}>Loading rates…</div>
            )}
            {!ratesLoading && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  gap: 8,
                  flex: "1 1 auto",
                  minHeight: 0,
                  overflow: "auto",
                  alignContent: "start",
                }}
              >
                {shippingOptions.map((opt, i) => {
                  const eta = estimatedDeliveryDate(opt);
                  const tileUrgency = rateTileDueStyle(eta, earliestDueSelected);
                  const priceStr =
                    typeof opt.rate === "number"
                      ? `$${opt.rate.toFixed(2)}`
                      : opt.rate;
                  return (
                    <button
                      key={`${opt.code || "x"}-${i}`}
                      type="button"
                      onClick={() => onShipWithSelectedRate(opt)}
                      disabled={isShippingOverlay || loading}
                      style={{
                        aspectRatio: "1",
                        width: "100%",
                        minHeight: 0,
                        margin: 0,
                        borderRadius: 12,
                        ...tileUrgency,
                        cursor: isShippingOverlay || loading ? "not-allowed" : "pointer",
                        opacity: isShippingOverlay || loading ? 0.55 : 1,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: 6,
                        boxSizing: "border-box",
                        boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
                        textAlign: "center",
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 800, color: "#212121", lineHeight: 1.15, display: "block" }}>
                        {(opt.method || "Rate").replace(/\s+/g, " ").trim().slice(0, 36) || "Rate"}
                      </span>
                      {opt.list_rate != null &&
                      Number(opt.list_rate) > Number(opt.rate) + 0.009 ? (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            color: "#90a4ae",
                            textDecoration: "line-through",
                            marginTop: 4,
                          }}
                        >
                          ${Number(opt.list_rate).toFixed(2)}
                        </span>
                      ) : null}
                      <span style={{ fontSize: 15, fontWeight: 800, color: "#0d47a1", marginTop: 4 }}>{priceStr}</span>
                      <span style={{ fontSize: 10, fontWeight: 600, color: "#37474f", marginTop: 6, lineHeight: 1.2 }}>
                        {eta ? (
                          <>
                            Est. delivery
                            <br />
                            {formatArrivalLabel(eta)}
                          </>
                        ) : (
                          <>
                            {opt.delivery || "—"}
                            <br />
                            <span style={{ color: "#78909c" }}>Tap to ship</span>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => {
                  setShowRateModal(false);
                  setShowBoxModal(true);
                }}
                style={shipModalFooterBtn}
              >
                ← Boxes
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowRateModal(false);
                  setShowBoxModal(false);
                }}
                style={shipModalFooterBtn}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <LoginModal
        open={showLoginModal}
        onClose={() => setShowLoginModal(false)}
        onLogin={() => {
          // send them to backend login, then come back to this page
          window.location.href = `${API_BASE}/login?next=${encodeURIComponent(window.location.href)}`;
        }}
      />
    </div>
  );
}

