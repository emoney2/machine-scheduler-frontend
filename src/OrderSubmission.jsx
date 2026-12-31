import React, { useState, useEffect, useRef } from "react";
import axios from "axios";
import "./FileInput.css";
import { useLocation } from "react-router-dom";
import { useNavigate } from "react-router-dom";
import { API_ROOT } from "./apiRoot";
import { parseStudioPackageFile } from "./jrNeedlepointPackage";
import { useOrderArt, OrderArtCards, isIllustratorFile, canFit, saveOriginals } from "./OrderArt";
import BatchOrders from "./BatchOrders";
import { batchRunning, subscribeBatch, readDone } from "./batchRunner";


const LS_LAST_ACCEPTED_CUSTOMER_JOB_KEY = "jrco.last_accepted_customer_job.v1";

function loadLastAcceptedCustomerJob() {
  try {
    for (const store of [localStorage, sessionStorage]) {
      const raw = store.getItem(LS_LAST_ACCEPTED_CUSTOMER_JOB_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function saveLastAcceptedCustomerJob(job) {
  const payload = JSON.stringify(job);
  try {
    localStorage.setItem(LS_LAST_ACCEPTED_CUSTOMER_JOB_KEY, payload);
  } catch {
    // ignore quota / private mode
  }
  try {
    sessionStorage.setItem(LS_LAST_ACCEPTED_CUSTOMER_JOB_KEY, payload);
  } catch {
    // ignore
  }
}

/** Normalize varied /submit JSON shapes (axios unwraps response.data). */
function extractOrderNumbersFromSubmitResponse(data) {
  if (!data || typeof data !== "object") return { primary: null, back: null };
  const d = data.data && typeof data.data === "object" ? data.data : data;
  const primary =
    d.order ??
    d.orderNumber ??
    d.order_no ??
    d.orderNum ??
    (d.result && typeof d.result === "object" ? d.result.order : undefined);
  const back =
    d.back_order ?? d.backOrder ?? d.backOrderNumber ?? (d.result && d.result.back_order);
  const p =
    primary != null && String(primary).trim() !== "" ? String(primary).trim() : null;
  const b =
    back != null && String(back).trim() !== "" ? String(back).trim() : null;
  return { primary: p, back: b };
}

function extractPrimaryFileIdFromSubmitResponse(data) {
  if (!data || typeof data !== "object") return null;
  const d = data.data && typeof data.data === "object" ? data.data : data;
  const raw = d.primaryFileId ?? d.primary_file_id ?? d.fileId;
  if (raw != null && String(raw).trim() !== "") return String(raw).trim();
  return null;
}

/** Same-origin API path for Drive thumbnail proxy (works with <img src>). */
function driveThumbnailSrc(fileId) {
  if (!fileId) return "";
  const root = API_ROOT;
  return `${root}/drive/thumbnail?fileId=${encodeURIComponent(fileId)}&sz=w120`;
}

function extractDriveIdFromAny(link) {
  if (!link || typeof link !== "string") return null;
  const m =
    link.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) ||
    link.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return m ? m[1] : null;
}

function sameText(a, b) {
  return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
}

/** Orders still open for editing (Stage/Status not complete). */
function isNonCompleteJob(job) {
  const stage = String(job?.["Stage"] ?? job?.stage ?? "").trim().toUpperCase();
  const status = String(job?.["Status"] ?? job?.status ?? "").trim().toUpperCase();
  return (
    stage !== "COMPLETE" &&
    stage !== "COMPLETED" &&
    status !== "COMPLETE" &&
    status !== "COMPLETED"
  );
}

function orderIdFromJob(job) {
  if (!job || typeof job !== "object") return "";
  // Prefer orderId (always set by /jobs-for-company) — empty "Order #" must not block it.
  const candidates = [
    job.orderId,
    job["Order #"],
    job.orderNumber,
    job.OrderNumber,
    job["Order Number"],
    job["Order#"],
  ];
  for (const raw of candidates) {
    const s = String(raw ?? "").trim();
    if (!s || s === "?" || s.toLowerCase() === "order #") continue;
    return s;
  }
  return "";
}

/** True 100% reorder = same design/product/materials as the original job. */
function isTrueReorderEligible(form, reorderJob) {
  if (!form?.isReorder || !reorderJob) return false;
  if (!sameText(form.designName, reorderJob["Design"])) return false;
  if (!sameText(form.product, reorderJob["Product"])) return false;
  if (!sameText(form.backMaterial, reorderJob["Back Material"])) return false;
  if (!sameText(form.furColor, reorderJob["Fur Color"])) return false;
  if (!sameText(form.embBacking, reorderJob["EMB Backing"])) return false;
  for (let i = 0; i < 5; i += 1) {
    if (!sameText(form.materials?.[i], reorderJob[`Material${i + 1}`])) return false;
  }
  return true;
}

function pingLocalTrueReorderStamp({ order, sourceOrder, backOrder }) {
  if (!order || !sourceOrder) return;
  const qs = new URLSearchParams({
    order: String(order),
    from: String(sourceOrder),
  });
  if (backOrder) qs.set("back", String(backOrder));
  fetch(`http://127.0.0.1:5001/true-reorder?${qs.toString()}`, {
    mode: "no-cors",
  }).catch(() => {});
}

const blankNewMaterialData = (name = "") => ({
  materialName: name || "",
  unit: "",
  minInv: "",
  reorder: "",
  cost: "",
  vendor: "",
  color: "#000000",
});

function prefillNewMaterialData(name, meta = {}) {
  const m = meta[String(name || "").trim().toLowerCase()] || {};
  return {
    materialName: name || "",
    unit: m.unit || "",
    minInv: m.minInv || "",
    reorder: m.reorder || "",
    cost: m.cost || "",
    vendor: m.vendor || "",
    color: m.color || "#000000",
  };
}

const NEEDLEPOINT_BELT_SIZES = Array.from({ length: 54 - 28 + 1 }, (_, i) => String(28 + i));

function isNeedlepointProduct(product) {
  return String(product || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .includes("needlepoint");
}

/** Towels are outsourced — no Material / Fur / EMB Backing on submit. */
function isTowelProduct(product) {
  return String(product || "").toLowerCase().includes("towel");
}

function emptyNeedlepointSizes() {
  return Object.fromEntries(NEEDLEPOINT_BELT_SIZES.map((size) => [size, ""]));
}

function needlepointTotalQty(sizes) {
  return NEEDLEPOINT_BELT_SIZES.reduce((sum, size) => {
    const n = parseInt(String(sizes?.[size] ?? "").trim(), 10);
    return sum + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);
}

function isUnknownInventoryName(name, materialsInv, incompleteNames) {
  const n = String(name || "").trim();
  if (!n) return false;
  if (incompleteNames && incompleteNames.has(n.toLowerCase())) return true;
  const known = new Set(
    (materialsInv || [])
      .map((v) => String(v || "").trim().toLowerCase())
      .filter(Boolean)
  );
  return !known.has(n.toLowerCase());
}

/** First material / back / fur value that is not yet a complete inventory row. */
function findMissingMaterial(form, materialsInv, incompleteNames) {
  const unknown = (name) =>
    isUnknownInventoryName(name, materialsInv, incompleteNames);
  const mats = Array.isArray(form?.materials) ? form.materials : [];
  for (let i = 0; i < mats.length; i++) {
    if (unknown(mats[i])) {
      return { type: "materials", index: i, name: String(mats[i]).trim() };
    }
  }
  if (unknown(form?.backMaterial)) {
    return {
      type: "backMaterial",
      index: null,
      name: String(form.backMaterial).trim(),
    };
  }
  if (unknown(form?.furColor)) {
    return {
      type: "furColor",
      index: null,
      name: String(form.furColor).trim(),
    };
  }
  return null;
}

function normalizeInventoryKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Match a Photoshop swatch label to a Material Inventory name. */
function matchInventoryName(candidates, names) {
  const list = (Array.isArray(names) ? names : [])
    .map((n) => String(n || "").trim())
    .filter(Boolean);
  if (!list.length) return "";
  const indexed = list.map((raw) => ({ raw, key: normalizeInventoryKey(raw) }));
  for (const candidate of candidates) {
    const key = normalizeInventoryKey(candidate);
    if (!key) continue;
    const hit = indexed.find((row) => row.key === key);
    if (hit) return hit.raw;
  }
  const primary = candidates.map(normalizeInventoryKey).find(Boolean);
  if (!primary) return "";
  const tokens = primary.split(" ").filter((token) => token.length > 1);
  if (tokens.length >= 2) {
    const hits = indexed.filter((row) => {
      const words = row.key.split(" ");
      return tokens.every((token) => words.includes(token));
    });
    if (hits.length === 1) return hits[0].raw;
  }
  return "";
}

const PRINT_OUTLINE_NAMES = {
  alignment_stick_cover: "AlignmentStickCoverBlackOutline",
  barrel: "BarrelDriverBlackOutline",
  barrel_fairway: "BarrelFairwayBlackOutline",
  blade: "BladeBlackOutline",
  center_shaft_mallet: "CenterShaftMalletTBlackOutline",
  df3_mallet: "DF3MalletBlackOutline",
  fairway: "FairwayBlackOutline",
  hybrid: "HybridBlackOutline",
  mallet: "MalletBlackOutline",
  mid_mallet: "MidMalletBlackOutline",
};

function outlineNameForProductType(productType) {
  const key = String(productType || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return PRINT_OUTLINE_NAMES[key] || "";
}

function presentationSwatches(design) {
  const fromList = Array.isArray(design?.materials) ? design.materials : [];
  const swatches = [];
  const push = (category, colorName, name) => {
    const cat = String(category || "").trim();
    const color = String(colorName || "").trim();
    const explicit = String(name || "").trim();
    if (!cat && !color && !explicit) return;
    swatches.push({ category: cat, colorName: color, name: explicit });
  };
  fromList.forEach((item) => {
    if (typeof item === "string") push("", "", item);
    else if (item && typeof item === "object") {
      push(
        item.category || item.materialCategory,
        item.colorName || item.materialColorName,
        item.name
      );
    }
  });
  if (!swatches.length) {
    push(design?.materialCategory, design?.materialColorName, "");
  }
  return swatches.slice(0, 5);
}

function swatchMaterialLabel(swatch) {
  const explicit = String(swatch?.name || "").trim();
  if (explicit) return explicit;
  return [swatch?.category, swatch?.colorName].filter(Boolean).join(" ").trim();
}

// Headcover Studio product -> the order sheet's product. A Studio flat is the whole cover, so woods are "Full";
// a quilted design uses the "Quilted ..." product when the sheet has one.
const STUDIO_PRODUCT_ORDER_NAMES = {
  "driver": ["Driver Full"],
  "fairway": ["Fairway Full"],
  "hybrid": ["Hybrid Full"],
  "mini driver": ["Mini Driver Full"],
  "barrel": ["Barrell Driver", "Barrel Driver"],
  "barrel driver": ["Barrell Driver", "Barrel Driver"],
  "barrel fairway": ["Barrell Fairway", "Barrel Fairway"],
  "center shaft mallet": ["Center Shafted Mallet"],
  "center shafted mallet": ["Center Shafted Mallet"],
  "alignment stick": ["Alignment Stick Cover Full"],
  "alignment stick cover": ["Alignment Stick Cover Full"],
  "zipper pouch": ["Zipper Pouch Full"],
  "needlepoint belt": ["Needle Point Belt"],
  "printed towel": ["Printed Towel", "Printed Towels", "Towel", "Towels", "Golf Towel"],
  "yardage book holder": ["Yardagebook Holder"],
};
function matchProductFromPresentation(productType, productNames, designName = "") {
  const names = Array.isArray(productNames) ? productNames : [];
  const needle = String(productType || "").replace(/_/g, " ").toLowerCase().trim();
  if (!needle) return { match: "", ambiguous: false };
  const findName = (want) => names.find((p) => String(p).toLowerCase() === String(want).toLowerCase()) || "";
  const preferred = [...(STUDIO_PRODUCT_ORDER_NAMES[needle] || []), needle];
  if (/quilt/i.test(String(designName || ""))) {
    for (const want of preferred) {
      const q = findName(`Quilted ${want}`);
      if (q) return { match: q, ambiguous: false };
    }
  }
  for (const want of preferred) {
    const hit = findName(want);
    if (hit) return { match: hit, ambiguous: false };
  }
  const exact = findName(needle);
  if (exact) return { match: exact, ambiguous: false };
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, "i");
  const fuzzy = names.filter((p) => wordRe.test(String(p)));
  if (fuzzy.length === 1) return { match: fuzzy[0], ambiguous: false };
  if (fuzzy.length > 1) return { match: "", ambiguous: true };
  return { match: "", ambiguous: false };
}

/**
 * Map one presentation page's Photoshop swatches onto order-form fields.
 * Inventory names win when they match; otherwise the swatch label is used as typed.
 */
function buildPresentationAutofill(design, materialNames, productNames, fallbackDue = "") {
  const inventory = Array.isArray(materialNames) ? materialNames : [];
  const materials = [];
  const unmatched = [];
  presentationSwatches(design).forEach((swatch) => {
    const label = swatchMaterialLabel(swatch);
    const candidates = [];
    if (swatch.name) candidates.push(swatch.name);
    if (swatch.category && swatch.colorName) {
      candidates.push(`${swatch.category} ${swatch.colorName}`);
      candidates.push(`${swatch.colorName} ${swatch.category}`);
    } else if (swatch.colorName) {
      candidates.push(swatch.colorName);
    }
    if (label) candidates.push(label);
    const matched = matchInventoryName(candidates, inventory);
    const value = matched || label;
    if (!value) return;
    materials.push(value);
    if (!matched && inventory.length) unmatched.push(value);
  });

  const furRaw = String(design?.furColorName || "").trim();
  const furMatch = furRaw ? matchInventoryName([furRaw], inventory) : "";
  const furColor = furMatch || furRaw;
  const designName = String(design?.designName || design?.sourceName || "").trim();
  const product = matchProductFromPresentation(design?.productType || design?.product, productNames, designName);
  const pageLabel = design?.page ? `Page ${design.page}` : "This page";
  const bits = [];
  if (materials.length) {
    bits.push(materials.map((name, i) => `Material ${i + 1} “${name}”`).join(", "));
  } else {
    bits.push("no material swatch on this page");
  }
  if (furColor) bits.push(`Fur “${furColor}”`);
  else bits.push("no fur color on this page");
  if (product.match) bits.push(`Product “${product.match}”`);
  else if (product.ambiguous) {
    const kind = String(design?.productType || "").replace(/_/g, " ");
    bits.push(`product left blank (“${kind}” matches more than one)`);
  }
  if (designName) bits.push(`Design “${designName}”`);
  const quantity = Number(design?.quantity) > 0 ? String(Math.round(Number(design.quantity))) : "";
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
  const ownDue = isDate(design?.dueDate) ? String(design.dueDate) : "";
  // no due date on this page: use the one set on another page of the same PDF (same design first)
  const dueDate = ownDue || (isDate(fallbackDue) ? String(fallbackDue) : "");
  if (quantity) bits.push(`Qty ${quantity}`);
  if (ownDue) bits.push(`Due ${dueDate}`);
  else if (dueDate) bits.push(`Due ${dueDate} (from another design in this PDF)`);
  else bits.push("no due date set in the Studio, pick one");
  // Headcover Studio custom art that goes past the standard pattern: priced as a custom build
  const shape = String(design?.customShape || "");
  const shapeNote = shape === "addon" ? `CUSTOM SHAPE: ${design?.customShapeNote || "add-on pieces sewn into the seam"}. Price with the custom-shape up-charge.`
    : shape === "custom" ? "CUSTOM PATTERN: new cover shape. Quote as a custom build." : "";
  // an order started from a Client Portal approval: the customer's own notes go along
  const orderNotes = [shapeNote, String(design?.approvalNote || "").trim()].filter(Boolean).join(" ");
  if (shapeNote) bits.push(shape === "addon" ? "custom shape (add-on pieces): up-charge" : "custom pattern: quote");
  let note = `${pageLabel}: ${bits.join("; ")}.`;
  if (materials.length) note += " Enter the material % before submit.";
  if (unmatched.length) note += ` Not in inventory yet: ${unmatched.join(", ")}.`;
  if (furRaw && inventory.length && !furMatch) {
    note += ` Fur “${furRaw}” is not in inventory yet.`;
  }
  return {
    materials,
    furColor,
    product: product.match,
    designName,
    quantity,
    dueDate,
    note,
    orderNotes,
  };
}

/** Headcover Studio PDFs carry the club name: use it when it matches a customer in the directory. */
function normCompany(name) {
  let s = String(name || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().trim();
  [[/\bg\s*&\s*cc\b/g, "golf and country club"], [/\bcc\b/g, "country club"], [/\bgc\b/g, "golf club"]].forEach(([rx, full]) => { s = s.replace(rx, full); });
  s = s.replace(/&/g, " and ").replace(/^the\s+/, "");
  return s.replace(/[^a-z0-9]+/g, "");
}
function matchCompanyName(club, names) {
  const want = normCompany(club);
  if (!want) return "";
  return (Array.isArray(names) ? names : []).find((n) => normCompany(n) === want) || "";
}

/**
 * Tiny JPEG for localStorage when API did not return primaryFileId (older backend).
 */
function compressBlobPreviewToDataUrl(blobUrl, maxSide = 96, maxLen = 96000) {
  return new Promise((resolve) => {
    if (!blobUrl || typeof blobUrl !== "string") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(null);
          return;
        }
        const scale = Math.min(1, maxSide / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const c = document.createElement("canvas");
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, cw, ch);
        let q = 0.72;
        let dataUrl = c.toDataURL("image/jpeg", q);
        while (dataUrl.length > maxLen && q > 0.38) {
          q -= 0.06;
          dataUrl = c.toDataURL("image/jpeg", q);
        }
        resolve(dataUrl.length <= maxLen ? dataUrl : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = blobUrl;
  });
}

export default function OrderSubmission() {
  const [form, setForm] = useState({
    company: "",
    designName: "",
    quantity: "",
    product: "",
    price: "",
    dueDate: "",
    dateType: "Hard Date",
    shippingType: "UPS",
    salesRep: "",
    poNumber: "",
    materials: ["", "", "", "", ""],
    materialPercents: ["", "", "", "", ""],  // ← new
    backMaterial: "",
    embBacking: "Cut Away",
    furColor: "",
    notes: "",
  });

  const [prodFiles, setProdFiles] = useState([]);
  const [printFiles, setPrintFiles] = useState([]);
  const [prodPreviews, setProdPreviews] = useState([]);
  const [printPreviews, setPrintPreviews] = useState([]);
  /** When true, Print column is set to YES (checkbox or auto when file uploaded). */
  const [orderHasPrint, setOrderHasPrint] = useState(false);
  /** JR presentation PDF inspect result (jrco-manifest.json → flat PNG Drive ids). */
  const [jrPresentationInfo, setJrPresentationInfo] = useState(null);
  const [jrPresentationBusy, setJrPresentationBusy] = useState(false);
  /** Selected designId from a multi-page JR presentation (one flat per order). */
  const [jrSelectedDesignId, setJrSelectedDesignId] = useState("");
  /** Tile picker modal after Choose Files → Open on a JR presentation PDF. */
  const [jrTilePickerOpen, setJrTilePickerOpen] = useState(false);
  const [jrFlatPreviewBusy, setJrFlatPreviewBusy] = useState(false);
  /** True when selected page was rasterized from PDF (no Drive flat id). */
  const [jrUsedRasterizedPageFlat, setJrUsedRasterizedPageFlat] = useState(false);
  /** Keep the original presentation PDF so page re-picks still work after rasterize. */
  const jrPresentationPdfRef = useRef(null);
  /** Values last written from a presentation page, so a later page pick can replace them. */
  const jrAutofillRef = useRef({
    product: "",
    designName: "",
    furColor: "",
    materials: [],
  });
  const jrAutofillSigRef = useRef("");
  // Track preview URLs for cleanup on unmount (declared before applyJr… uses it)
  const prodPreviewUrlsRef = useRef(new Set());
  const printPreviewUrlsRef = useRef(new Set());
  const jrPrintSyncRef = useRef(0);

  const isJrPresentationPdfFile = (f) => {
    const name = String(f?.name || "").toLowerCase();
    return f?.type === "application/pdf" || name.endsWith(".pdf");
  };

  const dropLinkedPrintFromState = (nextFile) => {
    setPrintFiles((prev) => {
      const hadLinked = prev.some((f) => f && f.jrLinkedPrint);
      const next = prev.filter((f) => !(f && f.jrLinkedPrint));
      if (nextFile) next.push(nextFile);
      if (hadLinked && next.length === 0) setOrderHasPrint(false);
      return next;
    });
    setPrintPreviews((prev) => {
      prev.forEach((p) => {
        if (p && p.jrLinkedPrint && p.url && String(p.url).startsWith("blob:")) {
          URL.revokeObjectURL(p.url);
          printPreviewUrlsRef.current.delete(p.url);
        }
      });
      const next = prev.filter((p) => !(p && p.jrLinkedPrint));
      if (nextFile) {
        const url = URL.createObjectURL(nextFile);
        printPreviewUrlsRef.current.add(url);
        next.push({
          url,
          type: "application/pdf",
          name: nextFile.name,
          jrLinkedPrint: true,
        });
      }
      return next;
    });
  };

  const syncLinkedPrintPreview = async (design) => {
    const token = ++jrPrintSyncRef.current;
    const stillCurrent = () => token === jrPrintSyncRef.current;
    const printId = String(design?.printPdfDriveFileId || "").trim();
    const printSha = String(design?.printPdfSha256 || "").trim();
    const declaredKind = String(design?.printIdKind || "").trim();
    const printKind =
      declaredKind ||
      (printId ? (/^local:/i.test(printId) ? "local" : "drive") : "empty");
    if (!printId || printKind === "empty") {
      dropLinkedPrintFromState(null);
      return;
    }
    if (printKind === "local" || /^local:/i.test(printId)) {
      dropLinkedPrintFromState(null);
      alert(
        design?.printError ||
          "This page’s print PDF was never uploaded (local:). No print file was attached."
      );
      return;
    }
    const outlineToken = outlineNameForProductType(design?.productType);
    if (!outlineToken) {
      dropLinkedPrintFromState(null);
      const shown = String(design?.productType || "").trim() || "(empty)";
      alert(
        `No black-outline file name for product type "${shown}". The print PDF was not attached.`
      );
      return;
    }
    const label = outlineToken;
    try {
      const res = await axios.get(`${API_ROOT}/jrco-presentation/print-pdf`, {
        params: { fileId: printId, sha256: printSha },
        responseType: "blob",
        withCredentials: true,
        validateStatus: (s) => s < 500,
      });
      if (!stillCurrent()) return;
      const ctype = String(res.headers?.["content-type"] || res.data?.type || "");
      if (res.status !== 200 || !res.data || !res.data.size || /json/i.test(ctype)) {
        let msg = "Could not download the print PDF. It was not attached.";
        try {
          const text = await res.data.text();
          const parsed = JSON.parse(text);
          if (parsed?.error) msg = String(parsed.error);
        } catch (_) {}
        if (!stillCurrent()) return;
        dropLinkedPrintFromState(null);
        alert(msg);
        return;
      }
      const blob =
        res.data instanceof Blob && /pdf/i.test(res.data.type || ctype)
          ? res.data
          : new Blob([res.data], { type: "application/pdf" });
      const file = new File([blob], `${label}.pdf`, { type: "application/pdf" });
      file.jrLinkedPrint = true;
      file.jrPrintDriveFileId = printId;
      file.jrPrintSha256 = printSha;
      file.jrPrintProductType = String(design?.productType || "");
      dropLinkedPrintFromState(file);
    } catch (err) {
      if (!stillCurrent()) return;
      console.warn("JR print PDF preview failed:", err);
      dropLinkedPrintFromState(null);
      alert(
        err?.response?.data?.error ||
          err?.message ||
          "Could not download the print PDF. It was not attached."
      );
    }
  };

  const applyJrPresentationDesign = async (design) => {
    const id = String(design?.designId || "");
    if (!id) return;
    setJrSelectedDesignId(id);

    const flatName =
      design.suggestedFilename ||
      `${String(design.productType || "design").replace(/_/g, "-")}-flat.png`;
    const driveId = String(design?.flatPngDriveFileId || "").trim();
    const pageThumb = String(design?.pageThumbDataUrl || "").trim();
    const hasDriveFlat =
      design?.idKind === "drive" && driveId && !/^local:/i.test(driveId);

    // Production preview should show the immutable flat PNG, not the multi-page PDF.
    let previewUrl = "";
    let previewType = "image/png";
    let rasterizedFile = null;
    setJrFlatPreviewBusy(true);
    try {
      if (hasDriveFlat) {
        try {
          const res = await axios.get(`${API_ROOT}/jrco-presentation/flat-preview`, {
            params: { fileId: driveId, sz: "w640" },
            responseType: "blob",
            withCredentials: true,
            validateStatus: (s) => s < 500,
          });
          const ctype = String(res.headers?.["content-type"] || res.data?.type || "");
          if (
            res.status === 200 &&
            res.data &&
            res.data.size > 0 &&
            /^image\//i.test(ctype)
          ) {
            previewUrl = URL.createObjectURL(res.data);
            prodPreviewUrlsRef.current.add(previewUrl);
            previewType = ctype || "image/jpeg";
          }
        } catch (err) {
          console.warn("JR flat preview fetch failed:", err);
        }
        setJrUsedRasterizedPageFlat(false);
      } else if (design?.idKind === "studio" && design.studio && jrPresentationInfo?.studio) {
        // Headcover Studio design: redraw its 300 dpi production flat from the recipe saved in the PDF.
        // (custom art: the uploaded full-size layout is the flat; check it's the finished art first)
        const customArt = design.studio?.spec?.kind === "custom" ? design.studio.spec.custom || {} : null;
        if (customArt && customArt.status !== "final" &&
            !window.confirm(`This custom design is still marked "${customArt.status === "progress" ? "Art in progress" : "Sketch"}" in Headcover Studio.\n\nUse the art as it is for this order?`)) return;
        try {
          const { rebuildFlat } = await import("./headcoverStudio/rebuild");
          const pngBlob = await rebuildFlat(jrPresentationInfo.studio, design.studio, 300);
          const safeFlatName = String(flatName || "studio-flat.png").replace(/\.[^.]+$/, "") + (pngBlob.type === "image/jpeg" ? ".jpg" : ".png");   // a painted towel comes as a JPEG
          rasterizedFile = new File([pngBlob], safeFlatName, { type: pngBlob.type || "image/png" });
          previewUrl = URL.createObjectURL(pngBlob);
          prodPreviewUrlsRef.current.add(previewUrl);
          previewType = pngBlob.type || "image/png";
          setJrUsedRasterizedPageFlat(true);
          // The order gets the flat PNG, never the multi-page PDF, as its Image.
          setProdFiles((prev) => {
            const kept = prev.filter(
              (f) =>
                !isJrPresentationPdfFile(f) &&
                !/-flat\.(png|jpg)$/i.test(f.name || "") &&
                !(f.name === safeFlatName)
            );
            return [...kept, rasterizedFile];
          });
        } catch (err) {
          console.warn("Studio flat rebuild failed:", err);
          alert(`Couldn't build the 300 dpi flat for that design: ${err?.message || err}. Attach a flat PNG under Production Files, or try again.`);
          return;
        }
      } else {
        // PDF exported without Drive flats — rasterize the selected page for upload.
        const pdfFile =
          jrPresentationPdfRef.current ||
          prodFiles.find(
            (f) =>
              isJrPresentationPdfFile(f) &&
              (!jrPresentationInfo?.filename ||
                String(f.name || "") === String(jrPresentationInfo.filename || ""))
          ) ||
          prodFiles.find((f) => isJrPresentationPdfFile(f));
        if (!pdfFile) {
          alert(
            "Could not find the presentation PDF to rasterize this page. Re-attach the PDF and try again."
          );
          return;
        }
        try {
          const fd = new FormData();
          fd.append("pdf", pdfFile, pdfFile.name || "presentation.pdf");
          fd.append("page", String(design.page || 1));
          const res = await axios.post(
            `${API_ROOT}/jrco-presentation/page-flat`,
            fd,
            {
              withCredentials: true,
              responseType: "blob",
              validateStatus: (s) => s < 500,
            }
          );
          const ctype = String(res.headers?.["content-type"] || res.data?.type || "");
          if (res.status >= 400 || !res.data || !res.data.size) {
            let msg =
              "Could not rasterize that PDF page. Attach a flat PNG manually under Production Files.";
            try {
              const text = await res.data.text();
              const parsed = JSON.parse(text);
              if (parsed?.error) msg = String(parsed.error);
            } catch (_) {}
            alert(msg);
            return;
          }
          if (!/^image\//i.test(ctype) && ctype && ctype !== "application/octet-stream") {
            alert("Unexpected response when rasterizing PDF page.");
            return;
          }
          const safeFlatName = String(flatName || "page-flat.png").toLowerCase().endsWith(
            ".png"
          )
            ? String(flatName || "page-flat.png")
            : `${String(flatName || "page-flat").replace(/\.[^.]+$/, "")}.png`;
          const pngBlob =
            res.data instanceof Blob && /^image\//i.test(res.data.type || "")
              ? res.data
              : new Blob([res.data], { type: "image/png" });
          rasterizedFile = new File([pngBlob], safeFlatName, {
            type: "image/png",
          });
          previewUrl = URL.createObjectURL(pngBlob);
          prodPreviewUrlsRef.current.add(previewUrl);
          previewType = "image/png";
          setJrUsedRasterizedPageFlat(true);
          // Keep only the order-folder PNG — never submit the multi-page PDF as Image.
          setProdFiles((prev) => {
            const kept = prev.filter(
              (f) =>
                !isJrPresentationPdfFile(f) &&
                !String(f.name || "").toLowerCase().endsWith("-flat.png")
            );
            return [...kept, rasterizedFile];
          });
        } catch (err) {
          console.warn("JR page-flat rasterize failed:", err);
          alert(
            err?.response?.data?.error ||
              err?.message ||
              "Could not rasterize that PDF page."
          );
          return;
        }
      }
      await syncLinkedPrintPreview(design);
    } finally {
      setJrFlatPreviewBusy(false);
    }
    // Fall back to the PDF page tile so the preview is never a broken <img>.
    if (!previewUrl && pageThumb) {
      previewUrl = pageThumb;
      previewType = "image/jpeg";
    }

    if (previewUrl) {
      setProdPreviews((prev) => {
        const nextPreview = {
          url: previewUrl,
          type: previewType,
          name: flatName,
          jrPresentationFlat: true,
          designId: id,
          productType: design.productType || "",
          page: design.page,
          rasterizedFromPdf: !hasDriveFlat,
        };
        if (!prev.length) return [nextPreview];
        let replaced = false;
        const mapped = prev.map((p) => {
          const isJrPdfOrFlat =
            p.jrPresentationFlat ||
            p.type === "application/pdf" ||
            String(p.name || "").toLowerCase().endsWith(".pdf");
          if (!isJrPdfOrFlat) return p;
          replaced = true;
          return nextPreview;
        });
        return replaced ? mapped : [...mapped, nextPreview];
      });
    }

  };

  const location = useLocation();
  const reorderJob = location.state?.reorderJob;
  const navigate = useNavigate();
  const [isPrefilling, setIsPrefilling] = useState(false);
  const [isSubmittingOverlay, setIsSubmittingOverlay] = useState(false);
  const [showSuccessOverlay, setShowSuccessOverlay] = useState(false);
  const [successWasEdit, setSuccessWasEdit] = useState(false);
  const [prodFilesLoading, setProdFilesLoading] = useState(false);
  const [printFilesLoading, setPrintFilesLoading] = useState(false);
  const [suggestingMaterials, setSuggestingMaterials] = useState(false);
  const [materialSuggestNote, setMaterialSuggestNote] = useState("");
  const [materialSuggestErr, setMaterialSuggestErr] = useState("");
  const [overlayVisibleOnce, setOverlayVisibleOnce] = useState(false);
  const [hasStartedLoadingFiles, setHasStartedLoadingFiles] = useState(false);
  const [lastAcceptedCustomerJob, setLastAcceptedCustomerJob] = useState(() =>
    loadLastAcceptedCustomerJob()
  );
  const [lastJobThumbFailed, setLastJobThumbFailed] = useState(false);
  const [reorderingLastJob, setReorderingLastJob] = useState(false);
  const [trueReorder, setTrueReorder] = useState(false);
  /** When set, submit patches this existing order instead of creating a new one. */
  const [editingOrderNumber, setEditingOrderNumber] = useState(null);
  const [editingBackOrderNumber, setEditingBackOrderNumber] = useState("");
  const [loadingEditJob, setLoadingEditJob] = useState(false);
  /** Company → open-order picker (edit any non-complete order). */
  const [showEditOrderPicker, setShowEditOrderPicker] = useState(false);
  const [editPickerCompany, setEditPickerCompany] = useState("");
  const [editPickerJobs, setEditPickerJobs] = useState([]);
  const [editPickerLoading, setEditPickerLoading] = useState(false);
  const editPickerJobsReqRef = useRef(null);
  const editPickerDebounceRef = useRef(null);
  /** Existing Drive thumbnails shown while editing (not re-uploaded unless replaced). */
  const [editExistingProdThumbs, setEditExistingProdThumbs] = useState([]);
  const [editExistingPrintThumbs, setEditExistingPrintThumbs] = useState([]);

  useEffect(() => {
    setLastJobThumbFailed(false);
  }, [
    lastAcceptedCustomerJob?.orderNumber,
    lastAcceptedCustomerJob?.previewFileId,
    lastAcceptedCustomerJob?.thumbDataUrl,
  ]);

  useEffect(() => {
    const syncFromStorage = () => {
      const j = loadLastAcceptedCustomerJob();
      setLastAcceptedCustomerJob(j);
    };
    window.addEventListener("storage", syncFromStorage);
    const onVis = () => {
      if (document.visibilityState === "visible") syncFromStorage();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("storage", syncFromStorage);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // NEW: loading flags for catalog fetches
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [loadingProducts, setLoadingProducts]   = useState(false);
  const [loadingMaterials, setLoadingMaterials] = useState(false);
  const [loadingSalesReps, setLoadingSalesReps] = useState(false);

  const isLoadingCatalog =
    loadingDirectory || loadingProducts || loadingMaterials || loadingSalesReps;

  const getLoadingMessage = () => {
    if (loadingDirectory) return "Loading customers…";
    if (loadingProducts)  return "Loading products…";
    if (loadingMaterials) return "Loading materials…";
    if (loadingSalesReps) return "Loading sales reps…";
    return "Loading…";
  };


  // list of company‐name options from Directory sheet
  const [companies, setCompanies] = useState([]);
  const companyInputRef = useRef(null);

  // Sales Rep names from "Sales Rep" sheet (Order Submission REP dropdown)
  const [salesReps, setSalesReps] = useState([]);

  // product list + input ref
  const [products, setProducts] = useState([]);
  const productInputRef = useRef(null);

  // ─── MATERIALS inventory + refs ───────────────────────────────
  const [materialsInv, setMaterialsInv] = useState([]);
  const [incompleteMaterials, setIncompleteMaterials] = useState(() => new Set());
  const [materialInvMeta, setMaterialInvMeta] = useState({});
  // an array of refs for Material1–5
  const materialInputRefs = useRef([null, null, null, null, null]);
  // single ref for Back Material
  const backMaterialRef = useRef(null);
  // ─── FUR COLORS list + input ref ───────────────────────────────
  const furColorRef = useRef(null);

  // ─── New-Material modal state & data ─────────────────────────
  const [isNewMaterialModalOpen, setIsNewMaterialModalOpen] = useState(false);
  const [modalMaterialField, setModalMaterialField] = useState(null);
  const [vendorsList, setVendorsList] = useState([]); // from Material Inventory column K (Vendor)
  const [newMaterialData, setNewMaterialData] = useState(blankNewMaterialData());
  const [newMaterialErrors, setNewMaterialErrors] = useState({});

  const handleNewMaterialChange = (e) => {
    const { name, value } = e.target;
    setNewMaterialData((prev) => ({ ...prev, [name]: value }));
  };


  // ─── New‐Company modal state & data ───────────────────────────
  const [isNewCompanyModalOpen, setIsNewCompanyModalOpen] = useState(false);
  const [newCompanyData, setNewCompanyData] = useState({
    companyName: form.company,
    contactFirstName: "",
    contactLastName: "",
    contactEmailAddress: "",
    streetAddress1: "",
    streetAddress2: "",
    city: "",
    state: "",
    zipCode: "",
    phoneNumber: "",
  });
  const [newCompanyErrors, setNewCompanyErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress]  = useState(0);
  // ─── NEW: track “unknown product” pop-up ───────────────────────
  const [isNewProductModalOpen, setIsNewProductModalOpen] = useState(false);
  const [newProductName, setNewProductName]         = useState("");
  const [newProductData, setNewProductData] = useState({
    product: "",
    printTime: "",
    foamHalf: "",
    foam38: "",
    foam14: "",
    foam18: "",
    magnetN: "",
    magnetS: "",
    elasticHalf: "",
    length: "",
    width: "",
    depth: "",
    blackGrommets: "",    // <— new
    paracordFt: "",       // <— new
    cordStoppers: ""      // <— new
  });

  const [modalSubmitting, setModalSubmitting] = useState(false);

  // ─── Reorder modal state & handlers ─────────────────────────────
  const [isReorderModalOpen, setIsReorderModalOpen] = useState(false);
  const [reorderData, setReorderData] = useState({
    previousOrder: "",
    newDueDate: "",
    newDateType: "Hard Date",
    notes: "",
    previewUrl: ""
  });

  const [useOrderShipAddress, setUseOrderShipAddress] = useState(false);
  const [showOrderShipAddressModal, setShowOrderShipAddressModal] = useState(false);
  const [orderShipAddressForm, setOrderShipAddressForm] = useState({
    companyName: "",
    contactName: "",
    phone: "",
    street1: "",
    street2: "",
    city: "",
    state: "",
    zip: "",
  });
  const [needlepointSizes, setNeedlepointSizes] = useState(() => emptyNeedlepointSizes());
  const isNeedlepoint = isNeedlepointProduct(form.product);
  const isTowel = isTowelProduct(form.product);
  const skipsMaterials = isNeedlepoint || isTowel;

  useEffect(() => {
    if (!isNeedlepoint) return;
    const total = needlepointTotalQty(needlepointSizes);
    setForm((prev) => {
      const next = total > 0 ? String(total) : "";
      if (String(prev.quantity || "") === next) return prev;
      return { ...prev, quantity: next };
    });
  }, [isNeedlepoint, needlepointSizes]);

  const normalizeOrderShipAddress = (raw = {}) => {
    const toStateAbbr = (v = "") => String(v || "").trim().toUpperCase().slice(0, 2);
    const toZip5 = (v = "") => {
      const m = String(v || "").match(/(\d{5})/);
      return m ? m[1] : "";
    };
    return {
      companyName: String(raw.companyName || "").trim(),
      contactName: String(raw.contactName || "").trim(),
      phone: String(raw.phone || "").trim(),
      street1: String(raw.street1 || "").trim(),
      street2: String(raw.street2 || "").trim(),
      city: String(raw.city || "").trim(),
      state: toStateAbbr(raw.state),
      zip: toZip5(raw.zip),
    };
  };

  const validateOrderShipAddress = (raw = {}) => {
    const a = normalizeOrderShipAddress(raw);
    if (!a.street1 || !a.city || a.state.length !== 2 || a.zip.length !== 5) {
      return {
        ok: false,
        message: "Please enter a valid shipping address (street, city, 2-letter state, 5-digit ZIP).",
      };
    }
    return { ok: true, value: a };
  };

  const handleOrderShipAddressInputChange = (e) => {
    const { name, value } = e.target;
    setOrderShipAddressForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleReorderChange = (e) => {
    const { name, value } = e.target;
    setReorderData(d => ({ ...d, [name]: value }));
  };

  const loadJobForOrderNumber = async (orderNumber, company) => {
    let job = null;
    const companyName = String(company || "").trim();
    if (companyName) {
      const { data } = await axios.get(
        `${API_ROOT}/jobs-for-company?company=${encodeURIComponent(companyName)}`
      );
      const jobs = data?.jobs || [];
      job =
        jobs.find(
          (j) => String(j["Order #"] || j.orderId || "").trim() === String(orderNumber)
        ) || null;
    }
    if (!job) {
      const { data } = await axios.get(
        `${API_ROOT}/orders/${encodeURIComponent(orderNumber)}`
      );
      if (data?.error) {
        throw new Error(data.error);
      }
      job = data;
    }
    return job;
  };

  const collectDriveFileIdsFromImageField = (imageField) => {
    const raw = String(imageField || "");
    const ids = [];
    const re = /\/file\/d\/([A-Za-z0-9_-]{10,})|[?&]id=([A-Za-z0-9_-]{10,})/g;
    let m;
    while ((m = re.exec(raw))) {
      const id = m[1] || m[2];
      if (id && !ids.includes(id)) ids.push(id);
    }
    return ids;
  };

  /** Normalize sheet due dates (ISO, M/D/YYYY, or Sheets serial) for <input type="date">. */
  const normalizeDueDateForInput = (raw) => {
    if (raw == null || raw === "") return "";
    if (typeof raw === "number" && Number.isFinite(raw)) {
      const ms = Math.round((raw - 25569) * 86400 * 1000);
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (mdy) {
      const mm = mdy[1].padStart(2, "0");
      const dd = mdy[2].padStart(2, "0");
      let yyyy = mdy[3];
      if (yyyy.length === 2) yyyy = `20${yyyy}`;
      return `${yyyy}-${mm}-${dd}`;
    }
    const parsed = Date.parse(s);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
    return "";
  };

  const loadEditExistingThumbnails = async (job) => {
    const prodIds = collectDriveFileIdsFromImageField(job?.Image || job?.["Production Files"]);
    setEditExistingProdThumbs(
      prodIds.slice(0, 8).map((id) => ({
        id,
        url: driveThumbnailSrc(id),
        name: id,
      }))
    );

    const printFolderMatch = String(job?.["Print Files"] || "").match(
      /\/folders\/([A-Za-z0-9_-]{10,})/
    );
    if (!printFolderMatch) {
      setEditExistingPrintThumbs([]);
      return;
    }
    try {
      const res = await fetch(
        `${API_ROOT}/list-folder-files?folderId=${printFolderMatch[1]}`
      );
      const data = await res.json();
      const files = Array.isArray(data?.files) ? data.files : [];
      setEditExistingPrintThumbs(
        files.slice(0, 8).map((f) => ({
          id: f.id,
          url: driveThumbnailSrc(f.id),
          name: f.name || f.id,
        }))
      );
    } catch {
      setEditExistingPrintThumbs([]);
    }
  };

  const applyJobToFormForEdit = (job) => {
    const orderNum = orderIdFromJob(job);
    setEditingOrderNumber(orderNum);
    const lastMatches =
      String(lastAcceptedCustomerJob?.orderNumber || "").trim() === orderNum;
    const maybeBack = lastMatches
      ? String(lastAcceptedCustomerJob?.backOrderNumber || "").trim()
      : String(
          job["Back Order #"] ||
            job["Back Order"] ||
            job.backOrderNumber ||
            job.back_order ||
            ""
        ).trim();
    setEditingBackOrderNumber(maybeBack);

    setForm((prev) => ({
      ...prev,
      company: job["Company Name"] || "",
      designName: job["Design"] || "",
      quantity: job["Quantity"] != null ? String(job["Quantity"]) : "",
      product: job["Product"] || "",
      price: job["Price"] != null ? String(job["Price"]) : "",
      dueDate: normalizeDueDateForInput(job["Due Date"]),
      dateType: job["Hard Date/Soft Date"] || "Hard Date",
      shippingType: /local/i.test(
        String(
          job["Shipping Method"] ||
            job["Shipping Type"] ||
            job["Ship Via"] ||
            ""
        )
      )
        ? "Local Delivery"
        : "UPS",
      salesRep:
        job["REP"] ?? job["Sales Rep"] ?? job["Referral"] ?? "",
      poNumber:
        job["PO #"] ?? job["PO"] ?? job["Customer PO #"] ?? "",
      notes: job["Notes"] || "",
      materials: [
        job["Material1"] || "",
        job["Material2"] || "",
        job["Material3"] || "",
        job["Material4"] || "",
        job["Material5"] || "",
      ],
      materialPercents: [1, 2, 3, 4, 5].map((n) => {
        const keyNoSpace = `Material${n}%`;
        const keyWithSpace = `Material ${n}%`;
        const keyPercent = `Material${n} Percent`;
        const keySpacePercent = `Material ${n} Percent`;
        const raw =
          job[keyNoSpace] ??
          job[keyWithSpace] ??
          job[keyPercent] ??
          job[keySpacePercent] ??
          "";
        return raw !== "" && raw !== null && raw !== undefined
          ? String(raw).trim()
          : "";
      }),
      backMaterial: job["Back Material"] || "",
      embBacking: job["EMB Backing"] || "Cut Away",
      furColor: job["Fur Color"] || "",
      isReorder: false,
    }));

    const printYes = String(job["Print"] || "").trim().toUpperCase() === "YES";
    setOrderHasPrint(printYes);

    const shipStreet =
      job["Order Ship Street 1"] || job["Shipping Street Address 1"] || "";
    if (String(shipStreet || "").trim()) {
      setUseOrderShipAddress(true);
      setOrderShipAddressForm({
        companyName: job["Order Ship Company"] || job["Company Name"] || "",
        contactName: job["Order Ship Contact"] || "",
        phone: job["Order Ship Phone"] || "",
        street1: job["Order Ship Street 1"] || "",
        street2: job["Order Ship Street 2"] || "",
        city: job["Order Ship City"] || "",
        state: job["Order Ship State"] || "",
        zip: job["Order Ship ZIP"] || job["Order Ship Zip"] || "",
      });
    } else {
      setUseOrderShipAddress(false);
    }

    // Do not re-download files as File objects — only replace when user uploads new ones.
    setProdFiles([]);
    setPrintFiles([]);
    setProdPreviews([]);
    setPrintPreviews([]);
    orderArt.clear();
    setTrueReorder(false);
    setJrPresentationInfo(null);
    setJrSelectedDesignId("");
    setJrUsedRasterizedPageFlat(false);
    jrPresentationPdfRef.current = null;

    if (isNeedlepointProduct(job["Product"]) && orderNum) {
      axios
        .get(`${API_ROOT}/needlepoint/order/${encodeURIComponent(orderNum)}`, {
          withCredentials: true,
        })
        .then((res) => {
          const sizes = res.data?.order?.sizes || {};
          setNeedlepointSizes((prev) => {
            const next = { ...emptyNeedlepointSizes(), ...prev };
            NEEDLEPOINT_BELT_SIZES.forEach((size) => {
              if (sizes[size]) next[size] = String(sizes[size]);
            });
            return next;
          });
        })
        .catch(() => {});
    }
  };

  const clearEditMode = () => {
    setEditingOrderNumber(null);
    setEditingBackOrderNumber("");
    setEditExistingProdThumbs([]);
    setEditExistingPrintThumbs([]);
  };

  const closeEditOrderPicker = () => {
    setShowEditOrderPicker(false);
    setEditPickerCompany("");
    setEditPickerJobs([]);
    setEditPickerLoading(false);
    if (editPickerJobsReqRef.current) {
      editPickerJobsReqRef.current.cancel("Picker closed");
      editPickerJobsReqRef.current = null;
    }
    if (editPickerDebounceRef.current) {
      clearTimeout(editPickerDebounceRef.current);
      editPickerDebounceRef.current = null;
    }
  };

  /** Same as picking a job on /reorder: load full job, then prefill this form. */
  const handleReorderLastJob = async () => {
    const orderNumber = String(lastAcceptedCustomerJob?.orderNumber || "").trim();
    const company = String(lastAcceptedCustomerJob?.company || "").trim();
    if (!orderNumber || reorderingLastJob) return;

    setReorderingLastJob(true);
    try {
      const job = await loadJobForOrderNumber(orderNumber, company);
      clearEditMode();
      navigate("/order", { state: { reorderJob: job } });
    } catch (err) {
      console.error("❌ Failed to load last job for reorder:", err);
      alert("Failed to load that order for reorder.");
    } finally {
      setReorderingLastJob(false);
    }
  };

  /** Open company → open-order picker (any non-complete order). */
  const openEditOrderPicker = () => {
    if (loadingEditJob || reorderingLastJob) return;
    const seed = String(
      form.company || lastAcceptedCustomerJob?.company || ""
    ).trim();
    setShowEditOrderPicker(true);
    setEditPickerCompany(seed);
    setEditPickerJobs([]);
    if (seed && companies.some((c) => c.value === seed)) {
      loadEditPickerJobsForCompany(seed);
    }
  };

  const loadEditPickerJobsForCompany = async (value) => {
    const companyName = String(value || "").trim();
    if (!companyName) {
      setEditPickerJobs([]);
      return;
    }
    if (editPickerJobsReqRef.current) {
      editPickerJobsReqRef.current.cancel("New company selected");
    }
    const cancelTokenSource = axios.CancelToken.source();
    editPickerJobsReqRef.current = cancelTokenSource;
    setEditPickerLoading(true);
    try {
      const { data } = await axios.get(
        `${API_ROOT}/jobs-for-company?company=${encodeURIComponent(companyName)}`,
        { cancelToken: cancelTokenSource.token }
      );
      const openJobs = (data?.jobs || [])
        .map((j) => {
          const id = orderIdFromJob(j);
          if (!id) return j;
          return {
            ...j,
            orderId: id,
            "Order #": String(j["Order #"] || id).trim() || id,
          };
        })
        .filter(isNonCompleteJob);
      setEditPickerJobs(openJobs);
    } catch (err) {
      if (axios.isCancel(err)) return;
      console.error("Failed to load open orders for edit:", err);
      alert("Failed to load open orders for that company.");
      setEditPickerJobs([]);
    } finally {
      if (editPickerJobsReqRef.current === cancelTokenSource) {
        editPickerJobsReqRef.current = null;
      }
      setEditPickerLoading(false);
    }
  };

  const handleEditPickerCompanyChange = (e) => {
    const val = e.target.value;
    setEditPickerCompany(val);
    if (editPickerDebounceRef.current) {
      clearTimeout(editPickerDebounceRef.current);
    }
    editPickerDebounceRef.current = setTimeout(() => {
      if (companies.some((c) => c.value === val)) {
        loadEditPickerJobsForCompany(val);
      } else {
        setEditPickerJobs([]);
      }
    }, 300);
  };

  /** Load a selected open order into the submission form (Save Changes patches the sheet). */
  const handleSelectJobToEdit = async (job) => {
    if (loadingEditJob) return;
    const orderNumber = orderIdFromJob(job);
    if (!orderNumber) {
      console.warn("Edit Order clicked but job has no Order #:", job);
      alert(
        "This job is missing an Order #, so it can’t be opened for editing. Try refreshing and searching again."
      );
      return;
    }

    setLoadingEditJob(true);
    try {
      const company = String(
        job["Company Name"] || editPickerCompany || ""
      ).trim();
      let fullJob = null;
      try {
        fullJob = await loadJobForOrderNumber(orderNumber, company);
      } catch (loadErr) {
        console.warn("Full job fetch failed; using list row:", loadErr);
      }
      const jobToEdit = fullJob || {
        ...job,
        "Order #": orderNumber,
        orderId: orderNumber,
      };
      applyJobToFormForEdit(jobToEdit);
      await loadEditExistingThumbnails(jobToEdit);
      closeEditOrderPicker();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      console.error("❌ Failed to load order for edit:", err);
      alert("Failed to load that order for editing.");
      clearEditMode();
    } finally {
      setLoadingEditJob(false);
    }
  };


  // Extract the Drive fileId (works for ?id=... or /file/d/<id>/...)
  const extractDriveFileId = (link) => {
    if (!link) return "";
    try {
      if (link.includes("id=")) return link.split("id=")[1].split("&")[0];
      if (link.includes("/file/d/")) return link.split("/file/d/")[1].split("/")[0];
    } catch {}
    return "";
  };

  // Build the exact formula you like for the Preview cell (still renders a thumbnail)
  const buildPreviewFormulaFromId = (fileId) => {
    if (!fileId) return "";
    // Your current formula pattern, but we fill the id directly:
    // =IFNA(IMAGE("https://drive.google.com/uc?export=view&id=" & <id>), "No preview available")
    // Since we’re sending a single cell value, we inline the id string (no & needed).
    return `=IFNA(IMAGE("https://drive.google.com/uc?export=view&id=${fileId}"), "No preview available")`;
  };

  // If you already have a full thumbnail URL (drive.google.com/thumbnail?...), you can still IMAGE() it:
  const buildPreviewFormulaFromUrl = (url) => {
    if (!url) return "";
    return `=IFNA(IMAGE("${url}"), "No preview available")`;
  };


  const loadExistingOrder = async () => {
    if (!reorderData.previousOrder) return;

    try {
      const { data: old } = await axios.get(
        `${API_ROOT}/orders/${reorderData.previousOrder}`
      );

      const preview = extractDriveThumbnail(old["Image"] || "");

      setReorderData((d) => ({
        ...d,
        notes: old["Notes"] || "",
        newDateType: old["Hard/Soft Date"] || "Hard Date",
        previewUrl: preview,
      }));
    } catch (err) {
      console.error("❌ Could not load existing order:", err);
    }
  };

  const handleReorderSubmit = async () => {
    try {
      const payload = {
        previousOrder: reorderData.previousOrder,
        newDueDate: reorderData.newDueDate,
        newDateType: reorderData.newDateType,
        notes: reorderData.notes,
      };

      console.log("📦 Submitting reorder payload:", JSON.stringify(payload, null, 2));

      const response = await axios.post(`${API_ROOT}/reorder`, payload, {
        headers: { "Content-Type": "application/json" },
      });

      console.log("✅ Reorder response:", response.data);

      setIsReorderModalOpen(false);
      alert("Reorder created!");
    } catch (err) {
      console.error("❌ Error submitting reorder:", err);
      alert("Failed to submit reorder.");
    }
  };

  // Step 1: flags for unrecognized entries
  const companyInvalid   = form.company.trim() && !companies
    .map(c => c.value.toLowerCase())
    .includes(form.company.trim().toLowerCase());
  const productInvalid   = form.product.trim() && !products
    .map(p => p.toLowerCase())
    .includes(form.product.trim().toLowerCase());
  const materialsInvalid =
    !skipsMaterials && (
      form.materials.filter(m => m.trim()).some(m =>
        isUnknownInventoryName(m, materialsInv, incompleteMaterials)
      )
      || (
        form.backMaterial.trim() &&
        isUnknownInventoryName(form.backMaterial, materialsInv, incompleteMaterials)
      )
      || (
        form.furColor.trim() &&
        isUnknownInventoryName(form.furColor, materialsInv, incompleteMaterials)
      )
    );
  // Fur color is not needed for yardage book holders, scorecard holders,
  // towels, or any needlepoint product.
  const furNotNeeded = (() => {
    const p = form.product.trim().toLowerCase();
    return (
      p.includes("needlepoint") ||
      p.includes("towel") ||
      p.includes("yardage") ||
      p.includes("scorecard")
    );
  })();

  const formRef = useRef(null); // for automatic resubmit

  const handleNewProductChange = (e) => {
    const { name, value } = e.target;
    setNewProductData((p) => ({ ...p, [name]: value }));
  };

  const handleNewCompanyChange = (e) => {
    const { name, value } = e.target;
    setNewCompanyData((prev) => ({ ...prev, [name]: value }));
  };

// when user types, update form.company and show inline suggestion
const handleCompanyInput = (e) => {
  const raw = e.target.value;
  const inputType = e.nativeEvent?.inputType;

  // handle backspace/delete by just storing raw
  if (inputType?.startsWith("delete")) {
    setForm((prev) => ({ ...prev, company: raw }));
    return;
  }

  // attempt inline completion from the loaded names
  const match = companyNames.find((c) =>
    c.toLowerCase().startsWith(raw.toLowerCase())
  );

  if (match && raw !== match) {
    setForm((prev) => ({ ...prev, company: match }));
    // highlight only the appended text
    setTimeout(() => {
      const input = companyInputRef.current;
      input?.setSelectionRange(raw.length, match.length);
    }, 0);
  } else {
    setForm((prev) => ({ ...prev, company: raw }));
  }
};


// ─── PRODUCT inline‐typeahead (single definition) ──────────────
const handleProductInput = (e) => {
  const raw = e.target.value;
  const inputType = e.nativeEvent?.inputType;

  if (inputType?.startsWith("delete")) {
    setForm((prev) => ({ ...prev, product: raw }));
    return;
  }

  const match = productNames.find((p) =>
    p.toLowerCase().startsWith(raw.toLowerCase())
  );

  if (match && raw !== match) {
    setForm((prev) => ({ ...prev, product: match }));
    setTimeout(() => {
      const input = productInputRef.current;
      input?.setSelectionRange(raw.length, match.length);
    }, 0);
  } else {
    setForm((prev) => ({ ...prev, product: raw }));
  }
};


// ─── MATERIAL inline‐typeahead ─────────────────────────────────
const handleMaterialInput = (i) => (e) => {
  const raw = e.target.value;
  const inputType = e.nativeEvent?.inputType;

  if (!raw) {
    handleMaterialChange(i, "");
    return;
  }

  if (inputType?.startsWith("delete")) {
    handleMaterialChange(i, raw);
    return;
  }

  const match = materialNames.find(m =>
    m.toLowerCase().startsWith(raw.toLowerCase())
  );
  if (match && raw !== match) {
    handleMaterialChange(i, match);
    setTimeout(() => {
      const input = materialInputRefs.current[i];
      if (input) input.setSelectionRange(raw.length, match.length);
    }, 0);
  } else {
    handleMaterialChange(i, raw);
  }
};


// ─── BACK MATERIAL inline‐typeahead ─────────────────────────────
const handleBackMaterialInput = (e) => {
  const raw = e.target.value;
  const inputType = e.nativeEvent?.inputType;

  if (!raw) {
    setForm(prev => ({ ...prev, backMaterial: "" }));
    return;
  }

  if (inputType?.startsWith("delete")) {
    setForm(prev => ({ ...prev, backMaterial: raw }));
    return;
  }

  const match = materialNames.find(m =>
    m.toLowerCase().startsWith(raw.toLowerCase())
  );
  if (match && raw !== match) {
    setForm(prev => ({ ...prev, backMaterial: match }));
    setTimeout(() => {
      const input = backMaterialRef.current;
      if (input) input.setSelectionRange(raw.length, match.length);
    }, 0);
  } else {
    setForm(prev => ({ ...prev, backMaterial: raw }));
  }
};


  // ─── FUR COLOR inline‐typeahead ────────────────────────────────
  const handleFurColorInput = (e) => {
    const raw = e.target.value;
    const inputType = e.nativeEvent?.inputType;

    if (!raw) {
      setForm(prev => ({ ...prev, furColor: "" }));
      return;
    }

    if (inputType?.startsWith("delete")) {
      setForm(prev => ({ ...prev, furColor: raw }));
      return;
    }

    const match = furColorNames.find(m =>
      m.toLowerCase().startsWith(raw.toLowerCase())
    );
    if (match && raw !== match) {
      setForm(prev => ({ ...prev, furColor: match }));
      setTimeout(() => {
        const input = furColorRef.current;
        if (input) input.setSelectionRange(raw.length, match.length);
      }, 0);
    } else {
      setForm(prev => ({ ...prev, furColor: raw }));
    }
  };


  useEffect(() => {
    const fetchDirectory = async () => {
      setLoadingDirectory(true);
      try {
        const cfg = {
          withCredentials: true,
          timeout: 90000,
          validateStatus: s => s >= 200 && s < 400,
        };
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const res = await axios.get(`${API_ROOT}/directory`, cfg);
            const arr = Array.isArray(res.data) ? res.data : [];
            console.log(`[/directory] payload size (attempt ${attempt}):`, arr.length);
            const opts = arr
              .map((c) => ({ value: c, label: c }))
              .sort((a, b) => a.label.localeCompare(b.label));
            setCompanies(opts);
            return;
          } catch (err) {
            console.error(`Directory attempt ${attempt} failed:`, err?.message || err);
            if (attempt === 3) setCompanies([]);
            else await new Promise(r => setTimeout(r, 1000 * attempt));
          }
        }
      } finally {
        setLoadingDirectory(false);
      }
    };
    fetchDirectory();
  }, []);



   // ─── Fetch products ────────────────────────────────────────────────
  useEffect(() => {
    const fetchProducts = async () => {
      setLoadingProducts(true);
      try {
        const cfg = {
          withCredentials: true,
          timeout: 90000,
          validateStatus: s => s >= 200 && s < 400,
        };
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const res = await axios.get(`${API_ROOT}/products`, cfg);
            const arr = Array.isArray(res.data) ? res.data : [];
            console.log(`[/products] payload size (attempt ${attempt}):`, arr.length);
            setProducts(arr);
            return;
          } catch (err) {
            console.error(`Products attempt ${attempt} failed:`, err?.message || err);
            if (attempt === 3) setProducts([]);
            else await new Promise(r => setTimeout(r, 1000 * attempt));
          }
        }
      } finally {
        setLoadingProducts(false);
      }
    };
    fetchProducts();
  }, []);



  // ─── Fetch materials inventory from Sheet ──────────────────────
useEffect(() => {
  setLoadingMaterials(true);
  const cfg = {
    withCredentials: true,
    timeout: 45000,
    validateStatus: s => s >= 200 && s < 400,
  };
  axios.get(`${API_ROOT}/materials?details=1`, cfg)
    .then(res => {
      const raw = Array.isArray(res.data) ? res.data : [];
      const names = [];
      const incomplete = new Set();
      const meta = {};
      for (const row of raw) {
        if (typeof row === "string") {
          const n = row.trim();
          if (n) names.push(n);
          continue;
        }
        const n = String(row?.name || row?.materialName || "").trim();
        if (!n) continue;
        names.push(n);
        meta[n.toLowerCase()] = row;
        if (row.complete === false) incomplete.add(n.toLowerCase());
      }
      console.log("[/materials] payload size:", names.length, "incomplete:", incomplete.size);
      setMaterialsInv(names);
      setIncompleteMaterials(incomplete);
      setMaterialInvMeta(meta);
    })
    .catch(err => {
      console.error("Failed to load materials:", err?.message || err);
      setMaterialsInv([]);
    })
    .finally(() => setLoadingMaterials(false));
}, []);

  useEffect(() => {
    setLoadingSalesReps(true);
    const cfg = {
      withCredentials: true,
      timeout: 30000,
      validateStatus: (s) => s >= 200 && s < 400,
    };
    axios
      .get(`${API_ROOT}/sales-reps`, cfg)
      .then((res) => {
        const arr = Array.isArray(res.data) ? res.data : [];
        setSalesReps(arr);
      })
      .catch((err) => {
        console.error("Failed to load sales reps:", err?.message || err);
        setSalesReps([]);
      })
      .finally(() => setLoadingSalesReps(false));
  }, []);

  // Each customer's sales rep (the Directory's Sales Rep column): picking the customer fills in the REP. It can still
  // be changed on the order; a REP that was typed or picked by hand is never replaced.
  const [customerReps, setCustomerReps] = useState({});
  const autoRep = useRef("");
  useEffect(() => {
    axios
      .get(`${API_ROOT}/directory/reps`, { withCredentials: true, timeout: 60000 })
      .then((res) => {
        const m = {};
        Object.entries(res.data?.reps || {}).forEach(([c, r]) => { m[c.trim().toLowerCase()] = r; });
        setCustomerReps(m);
      })
      .catch((err) => console.warn("Customer reps not loaded:", err?.message || err));
  }, []);
  useEffect(() => {
    const rep = customerReps[String(form.company || "").trim().toLowerCase()] || "";
    setForm((prev) => {
      const cur = prev.salesRep || "";
      if (cur && cur !== autoRep.current) return prev;   // set by hand (or carried from the order being copied)
      if (cur === rep) return prev;
      autoRep.current = rep;
      return { ...prev, salesRep: rep };
    });
  }, [form.company, customerReps]);

  // ─── Fetch vendors (Material Inventory column K) for New Material dropdown ───
  useEffect(() => {
    const cfg = {
      withCredentials: true,
      timeout: 15000,
      validateStatus: s => s >= 200 && s < 400,
    };
    axios.get(`${API_ROOT}/vendors`, cfg)
      .then(res => {
        const arr = Array.isArray(res.data) ? res.data : [];
        const unique = [...new Set(arr.map(v => String(v || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        setVendorsList(unique);
      })
      .catch(() => setVendorsList([]));
  }, []);

  // A print preview means Print is YES. The box can still be checked with no file.
  useEffect(() => {
    if (printFiles.length > 0 || printPreviews.length > 0) setOrderHasPrint(true);
  }, [printFiles.length, printPreviews.length]);

  // ─── Cleanup blob URLs on component unmount to prevent memory leaks ───────────
  useEffect(() => {
    return () => {
      // Revoke all blob URLs when component unmounts
      prodPreviewUrlsRef.current.forEach((url) => {
        URL.revokeObjectURL(url);
      });
      printPreviewUrlsRef.current.forEach((url) => {
        URL.revokeObjectURL(url);
      });
      prodPreviewUrlsRef.current.clear();
      printPreviewUrlsRef.current.clear();
    };
  }, []); // Only run on mount/unmount




// for matching
const materialNames = materialsInv;

  useEffect(() => {
    const emptyAuto = {
      product: "",
      designName: "",
      furColor: "",
      materials: [],
      quantity: "",
      dueDate: "",
      company: "",
    };
    if (!jrSelectedDesignId || !jrPresentationInfo?.designs) {
      if (jrAutofillSigRef.current) {
        jrAutofillSigRef.current = "";
        jrAutofillRef.current = emptyAuto;
        setMaterialSuggestNote((prev) =>
          String(prev || "").startsWith("Page ") ? "" : prev
        );
      }
      return;
    }
    const design = jrPresentationInfo.designs.find(
      (d) => String(d.designId || "") === String(jrSelectedDesignId)
    );
    if (!design) return;
    const okDue = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d?.dueDate || ""));
    const others = jrPresentationInfo.designs.filter((d) => d !== design && okDue(d));
    const sameLetter = others.find((d) => design.designLetter && d.designLetter === design.designLetter);
    const fallbackDue = (sameLetter || others[0] || {}).dueDate || "";
    const fill = buildPresentationAutofill(design, materialNames, products, fallbackDue);
    fill.company = matchCompanyName(jrPresentationInfo.club, companies.map((o) => o.value));
    const signature = JSON.stringify({
      quantity: fill.quantity,
      dueDate: fill.dueDate,
      company: fill.company,
      orderNotes: fill.orderNotes,
      id: String(design.designId || ""),
      materials: fill.materials,
      furColor: fill.furColor,
      product: fill.product,
      designName: fill.designName,
    });
    if (jrAutofillSigRef.current === signature) return;
    jrAutofillSigRef.current = signature;
    const auto = jrAutofillRef.current;
    const owns = (current, previous) => {
      const cur = String(current || "").trim();
      const prevAuto = String(previous || "").trim();
      return !cur || cur === prevAuto;
    };
    setForm((prev) => {
      const next = { ...prev };
      if (owns(prev.furColor, auto.furColor)) next.furColor = fill.furColor || "";
      // quantity, due date and customer from Headcover Studio (only into empty or still-auto fields)
      if (owns(prev.quantity, auto.quantity) && (fill.quantity || auto.quantity)) next.quantity = fill.quantity || "";
      if (owns(prev.dueDate, auto.dueDate) && (fill.dueDate || auto.dueDate)) next.dueDate = fill.dueDate || "";
      if (fill.company && owns(prev.company, auto.company)) next.company = fill.company;
      if (owns(prev.notes, auto.orderNotes) && (fill.orderNotes || auto.orderNotes)) next.notes = fill.orderNotes || "";
      if (owns(prev.product, auto.product)) {
        if (fill.product) next.product = fill.product;
        else if (String(auto.product || "").trim()) next.product = "";
      }
      if (owns(prev.designName, auto.designName)) {
        if (fill.designName) next.designName = fill.designName;
        else if (String(auto.designName || "").trim()) next.designName = "";
      }
      const materials = Array.isArray(prev.materials)
        ? [...prev.materials]
        : ["", "", "", "", ""];
      const percents = Array.isArray(prev.materialPercents)
        ? [...prev.materialPercents]
        : ["", "", "", "", ""];
      while (materials.length < 5) materials.push("");
      while (percents.length < 5) percents.push("");
      for (let i = 0; i < 5; i++) {
        const nextName = fill.materials[i] || "";
        if (!owns(materials[i], auto.materials?.[i])) continue;
        if (String(materials[i] || "") !== nextName) {
          materials[i] = nextName;
          percents[i] = "";
        }
      }
      next.materials = materials.slice(0, 5);
      next.materialPercents = percents.slice(0, 5);
      return next;
    });
    jrAutofillRef.current = {
      product: fill.product || "",
      designName: fill.designName || "",
      furColor: fill.furColor || "",
      materials: [...fill.materials],
      quantity: fill.quantity || "",
      dueDate: fill.dueDate || "",
      company: fill.company || "",
      orderNotes: fill.orderNotes || "",
    };
    setMaterialSuggestNote(fill.note);
    setMaterialSuggestErr("");
  }, [jrSelectedDesignId, jrPresentationInfo, materialNames, products, companies]);

// make array of just the names for matching
const furColorNames = materialNames;

// prepare simple array of names
const companyNames = companies.map((opt) => opt.value);


  const productNames = products;


  /* ---------- Start orders from a Client Portal approval (/order?approval=<alert id>) ----------
     Each approved product is its own order: pick a line and the form fills in (company, design, product, quantity,
     due date, their notes, materials, fur, the 300 dpi artwork for that product). Justin checks it and submits;
     nothing is entered on its own. */
  const approvalId = new URLSearchParams(location.search).get("approval") || "";
  const [approval, setApproval] = useState(null);
  const [approvalErr, setApprovalErr] = useState("");
  const [approvalBusy, setApprovalBusy] = useState("");
  const [approvalDone, setApprovalDone] = useState({});   // "A|Driver" -> order #
  const [approvalLine, setApprovalLine] = useState("");
  const approvalRef = useRef({ info: null, line: null });
  const [approvalInfo, setApprovalInfo] = useState(null);   // the designs, for "Enter all orders"
  const jrInfoRef = useRef(null);
  const applyJrRef = useRef(null);
  applyJrRef.current = applyJrPresentationDesign;   // the latest one, so it sees the design just added
  useEffect(() => { jrInfoRef.current = jrPresentationInfo; }, [jrPresentationInfo]);
  const approvalKey = (l) => `${l.letter}|${l.product}`;
  const approvalStore = `jr-approval-done-${approvalId}`;
  useEffect(() => {
    if (!approvalId) return undefined;
    let off = false;
    try { setApprovalDone(JSON.parse(localStorage.getItem(approvalStore) || "{}") || {}); } catch (_) {}
    (async () => {
      try {
        const k = (await axios.get(`${API_ROOT}/portal/admin/approval/${encodeURIComponent(approvalId)}`, { withCredentials: true })).data;
        if (off) return;
        setApproval(k);
        setApprovalBusy("Getting the designs ready…");
        // everything comes from the Studio session saved under the design number: every design, the logo and the
        // club's colours. No PDF to find, whatever the customer folder is called, and any product they picked.
        const ses = await axios.get(`${API_ROOT}/headcover-studio/studio-session/${encodeURIComponent(k.designNo)}`, { withCredentials: true });
        const { orderInfoFromSession } = await import("./headcoverStudio/rebuild");
        const { info, missing } = await orderInfoFromSession(ses.data, k.lines, k.designNo);
        if (off) return;
        approvalRef.current.info = info;
        setApprovalInfo(info);
        if (missing.length) setApprovalErr(`Couldn't draw ${missing.join(", ")} from the Studio session. Enter ${missing.length === 1 ? "that one" : "those"} by hand.`);
        if (!off) setApprovalBusy("");
      } catch (e) {
        if (!off) { setApprovalBusy(""); setApprovalErr(e?.response?.data?.error || e?.message || "Couldn't load the approval."); }
      }
    })();
    return () => { off = true; };
  }, [approvalId, approvalStore]);

  // "Enter all orders" ticks products off as it goes, here too
  useEffect(() => subscribeBatch((b) => {
    if (!b || b.approvalId !== approvalId) return;
    const done = readDone(approvalId);
    setApprovalDone(done);
    if (b.status === "done") setApproval((a) => (a && a.lines.every((l) => done[approvalKey(l)]) ? { ...a, status: "done" } : a));
  }), [approvalId]);

  const waitFor = async (test, ms) => {
    const end = Date.now() + ms;
    while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    return test();
  };
  const startApprovalLine = async (line) => {
    const A = approval, R = approvalRef.current;
    if (!A || !R.info) return;
    setApprovalErr("");
    setApprovalLine(approvalKey(line));
    R.line = line;
    try {
      const built = R.info;
      const design0 = built && built.designs.find((d) => d.designLetter === line.letter && d.product === line.product);
      if (!design0) throw new Error(`${line.letter} ${line.product} couldn't be drawn from the Studio session. Enter it by hand.`);
      // the session's designs go in like a presentation PDF would (and again after each submit clears the form)
      if (!jrInfoRef.current || String(jrInfoRef.current.designNumber || "") !== String(A.designNo)) {
        setJrPresentationInfo({ ...built, designs: [...built.designs] });
        if (!(await waitFor(() => jrInfoRef.current && String(jrInfoRef.current.designNumber || "") === String(A.designNo), 5000))) throw new Error("The design didn't open.");
      }
      let design = design0;
      design = { ...design, quantity: line.qty, dueDate: A.neededBy || design.dueDate || "",
        approvalNote: [line.note ? `${line.product}: ${line.note}` : "", A.note ? `Customer note: ${A.note}` : "",
          A.reason ? `For ${A.reason}.` : ""].filter(Boolean).join(" ") };
      const id = String(design.designId);
      setJrPresentationInfo((prev) => (prev ? { ...prev, designs: [...prev.designs.filter((d) => String(d.designId) !== id), design] } : prev));
      await waitFor(() => (jrInfoRef.current?.designs || []).some((d) => String(d.designId) === id), 5000);
      await new Promise((r) => setTimeout(r, 0));
      setApprovalBusy("Building the artwork…");
      await applyJrRef.current(design);
      setJrTilePickerOpen(false);
      await new Promise((r) => setTimeout(r, 0));
      // what they approved, filled in straight (on top of the design's own autofill)
      setForm((prev) => ({ ...prev, company: A.company || prev.company, quantity: String(line.qty || prev.quantity || ""),
        dueDate: A.neededBy || prev.dueDate, notes: design.approvalNote || prev.notes }));
      setApprovalBusy("");
    } catch (e) {
      setApprovalBusy("");
      setApprovalErr(e?.message || "That line couldn't be filled in.");
    }
  };
  // "All jobs entered": done with this approval, take it off the portal inbox (whether or not every line went through here)
  const clearApproval = async () => {
    if (!approvalId) return;
    try {
      await axios.post(`${API_ROOT}/portal/admin/decide`, { alertId: approvalId, action: "dismiss" }, { withCredentials: true });
      setApproval((a) => (a ? { ...a, status: "done" } : a));
    } catch (e) {
      setApprovalErr(e?.response?.data?.error || "Couldn't clear it from the inbox. Try again.");
    }
  };
  const markApprovalDone = (orderNo) => {
    const line = approvalRef.current.line;
    if (!approvalId || !line || !approval) return;
    approvalRef.current.line = null;
    setApprovalLine("");
    setApprovalDone((prev) => {
      const next = { ...prev, [approvalKey(line)]: String(orderNo) };
      try { localStorage.setItem(approvalStore, JSON.stringify(next)); } catch (_) {}
      if (approval.lines.every((l) => next[approvalKey(l)]) && approval.status === "open") {   // every order in: off the inbox
        axios.post(`${API_ROOT}/portal/admin/decide`, { alertId: approvalId, action: "dismiss" }, { withCredentials: true })
          .then(() => setApproval((a) => (a ? { ...a, status: "done" } : a)))
          .catch((err) => console.warn("Approval not cleared from the inbox:", err));
      }
      return next;
    });
  };

  // Illustrator / EPS layouts: put on our own cut pattern when they don't match it (OrderArt.jsx)
  const orderArt = useOrderArt({
    company: form.company,
    product: form.product,
    onProduct: (p) => {
      const { match } = matchProductFromPresentation(p, products);
      if (match) setForm((prev) => (String(prev.product || "").trim() ? prev : { ...prev, product: match }));
    },
    setProdFiles,
    setProdPreviews,
    urlsRef: prodPreviewUrlsRef,
  });

  // remove the production file + its preview at index i
  const removeProdFile = (i) => {
    // Revoke blob URLs only (Studio package previews use data: URLs — do not revoke).
    setProdPreviews((prev) => {
      const url = prev[i]?.url;
      if (url && String(url).startsWith("blob:")) {
        URL.revokeObjectURL(url);
        prodPreviewUrlsRef.current.delete(url);
      }
      return prev.filter((_, idx) => idx !== i);
    });
    // Only update file array; leave form.designName alone
    setProdFiles((prevFiles) => {
      const next = prevFiles.filter((_, idx) => idx !== i);
      const stillHasPdf = next.some(
        (f) =>
          f &&
          (f.type === "application/pdf" ||
            String(f.name || "").toLowerCase().endsWith(".pdf"))
      );
      if (!stillHasPdf) {
        setJrPresentationInfo(null);
        setJrSelectedDesignId("");
        setJrUsedRasterizedPageFlat(false);
        jrPresentationPdfRef.current = null;
        dropLinkedPrintFromState(null);
      }
      return next;
    });
  };


  // remove the print file + its preview at index i
  const removePrintFile = (i) => {
    // Revoke the blob URL before removing to prevent memory leaks.
    // Removing the linked print preview means submit will not upload a print PDF.
    setPrintPreviews((prev) => {
      if (prev[i]?.url) {
        URL.revokeObjectURL(prev[i].url);
        printPreviewUrlsRef.current.delete(prev[i].url); // Remove from tracking
      }
      return prev.filter((_, idx) => idx !== i);
    });
    setPrintFiles((prev) => {
      const removed = prev[i];
      const next = prev.filter((_, idx) => idx !== i);
      if (removed?.jrLinkedPrint && next.length === 0) setOrderHasPrint(false);
      return next;
    });
  };


  const baseForSubmit = API_ROOT.replace(/\/api$/, "");
  const submitUrl = process.env.REACT_APP_ORDER_SUBMIT_URL || `${baseForSubmit}/submit`;


  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  // ─── Quick-pick Due Date (6/7/8/10 weeks) ─────────────────────
  const setDueDateWeeks = (weeks) => {
    const d = new Date();
    d.setDate(d.getDate() + weeks * 7);
    const iso = d.toISOString().split("T")[0];  // YYYY-MM-DD
    setForm((prev) => ({ ...prev, dueDate: iso }));
  };



  const promptNewMaterialIfUnknown = (type, index, rawName) => {
    if (isNewMaterialModalOpen) return false;
    const name = String(rawName || "").trim();
    if (!isUnknownInventoryName(name, materialsInv, incompleteMaterials)) return false;
    setIsSubmittingOverlay(false);
    setModalMaterialField({ type, index });
    setNewMaterialData(prefillNewMaterialData(name, materialInvMeta));
    setIsNewMaterialModalOpen(true);
    return true;
  };

  const handleMaterialChange = (i, val) => {
    setForm((prev) => {
      const m = [...prev.materials];
      m[i] = val;
      return { ...prev, materials: m };
    });
  };


  const handleMaterialPercentChange = (i, val) => {
    setForm((prev) => {
      const newPercents = [...prev.materialPercents];
      newPercents[i] = val;
      return { ...prev, materialPercents: newPercents };
    });
  };

  /** Optional: sample the same production artwork used for submit; prefill Material 1–5 + %. */
  const suggestMaterialsFromArtwork = async () => {
    setMaterialSuggestErr("");
    setMaterialSuggestNote("");

    const isImageName = (name) =>
      /\.(png|jpe?g|webp|gif|bmp)$/i.test(String(name || ""));
    const isImageFile = (f) =>
      !!f &&
      (String(f.type || "").startsWith("image/") || isImageName(f.name));

    // Same files attached for order submit — no separate upload
    let imageFile = prodFiles.find(isImageFile) || null;

    // Fallback: blob from the on-screen production preview (same attach)
    if (!imageFile) {
      const preview = prodPreviews.find(
        (p) =>
          p &&
          (String(p.type || "").startsWith("image/") || isImageName(p.name)) &&
          p.url
      );
      if (preview?.url) {
        try {
          const blob = await fetch(preview.url).then((r) => r.blob());
          const ext = (preview.name || "artwork.png").split(".").pop() || "png";
          imageFile = new File([blob], preview.name || `artwork.${ext}`, {
            type: blob.type || preview.type || "image/png",
          });
        } catch (e) {
          console.warn("Could not read production preview blob:", e);
        }
      }
    }

    if (!imageFile) {
      setMaterialSuggestErr(
        "Attach a PNG/JPG under Production Files first (the same file used to submit the order). PDF/EMB alone can’t be color-sampled yet."
      );
      return;
    }

    const alreadyFilled = form.materials.some((m) => String(m || "").trim());
    if (alreadyFilled) {
      const ok = window.confirm(
        "Replace current Material 1–5 and % with artwork suggestions? You can still edit afterward."
      );
      if (!ok) return;
    }

    setSuggestingMaterials(true);
    try {
      const fd = new FormData();
      fd.append("image", imageFile, imageFile.name || "artwork.png");
      fd.append("maxMaterials", "5");
      const res = await axios.post(`${API_ROOT}/suggest-materials`, fd, {
        withCredentials: true,
        timeout: 60000,
      });
      const data = res?.data || {};
      const suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
      if (!data.ok && data.error && !suggestions.length) {
        setMaterialSuggestErr(String(data.error));
        return;
      }
      if (!suggestions.length) {
        setMaterialSuggestErr(
          data.message ||
            data.error ||
            "No material matches found. Enter materials manually."
        );
        return;
      }

      setForm((prev) => {
        const materials = ["", "", "", "", ""];
        const materialPercents = ["", "", "", "", ""];
        suggestions.slice(0, 5).forEach((s, i) => {
          materials[i] = String(s.name || "").trim();
          materialPercents[i] = String(s.percent ?? "");
        });
        return { ...prev, materials, materialPercents };
      });

      const conf = Number(data.confidence);
      const confLabel =
        Number.isFinite(conf) && conf > 0
          ? ` · confidence ${Math.round(conf * 100)}%`
          : "";
      const summary = suggestions
        .map((s) => `${s.name} ${s.percent}%`)
        .join(", ");
      setMaterialSuggestNote(
        `From your production file (${imageFile.name}): ${summary}${confLabel}. Edit anything that looks wrong — submit still works the same.`
      );
    } catch (err) {
      const msg =
        err?.response?.data?.error ||
        err?.message ||
        "Suggestion failed. Enter materials manually.";
      setMaterialSuggestErr(String(msg));
    } finally {
      setSuggestingMaterials(false);
    }
  };

  const createPreviewForFile = async (f, urlsRef) => {
    // Studio .jrneedlepoint.json embeds a customer-view PNG — show that as the belt thumbnail.
    const studio = await parseStudioPackageFile(f);
    if (studio?.customerViewPng) {
      return {
        url: studio.customerViewPng,
        type: "image/png",
        name: f.name,
        studioPackage: true,
        designName: studio.designName,
        customerName: studio.customerName,
        leather: studio.leather,
        buckle: studio.buckle,
        productType: studio.productType,
        product: studio.product,
      };
    }
    const url = URL.createObjectURL(f);
    urlsRef.current.add(url);
    return { url, type: f.type || "", name: f.name };
  };

  const inspectJrPresentationPdf = async (file) => {
    const name = String(file?.name || "").toLowerCase();
    const isPdf =
      file?.type === "application/pdf" || name.endsWith(".pdf");
    if (!file || !isPdf) return null;
    const fd = new FormData();
    fd.append("pdf", file);
    const res = await axios.post(`${API_ROOT}/jrco-presentation/inspect`, fd, {
      withCredentials: true,
      // 400 = not a JR presentation / local: ids — still return body for UX
      validateStatus: (s) => s < 500,
    });
    if (res.status === 400 && res.data && res.data.error && !res.data.designs) {
      // Ordinary PDF without jrco-manifest — ignore quietly
      if (/missing jrco-manifest/i.test(String(res.data.error))) return null;
      return { ok: false, error: res.data.error, filename: file.name };
    }
    if (res.data && Array.isArray(res.data.designs)) {
      return { ...res.data, filename: file.name };
    }
    return null;
  };

  const handleFileChange = async (e, setter, previewSetter, urlsRef) => {
    let files = Array.from(e.target.files || []);
    if (!files.length) return;

    // A presentation PDF is production art. Choosing it in Print Files must not
    // attach the flat there or check Print.
    if (setter === setPrintFiles) {
      const kept = [];
      const presentationPdfs = [];
      for (const f of files) {
        const name = String(f?.name || "").toLowerCase();
        const isPdf = f?.type === "application/pdf" || name.endsWith(".pdf");
        if (!isPdf) {
          kept.push(f);
          continue;
        }
        try {
          const info = await inspectJrPresentationPdf(f);
          if (info && Array.isArray(info.designs) && info.designs.length) {
            presentationPdfs.push(f);
            continue;
          }
        } catch (err) {
          console.warn("JR presentation inspect failed:", err);
        }
        kept.push(f);
      }
      if (presentationPdfs.length) {
        const dt = new DataTransfer();
        presentationPdfs.forEach((f) => dt.items.add(f));
        await handleFileChange(
          { target: { files: dt.files } },
          setProdFiles,
          setProdPreviews,
          prodPreviewUrlsRef
        );
        try {
          e.target.value = "";
        } catch (_) {}
      }
      files = kept;
      if (!files.length) return;
    }

    if (setter === setProdFiles) {
      files.filter(isIllustratorFile).forEach((f) => orderArt.add(f));
      files = files.filter((f) => !isIllustratorFile(f));
      if (!files.length) return;
    }

    setter((prev) => [...prev, ...files]);
    const previews = await Promise.all(
      files.map((f) => createPreviewForFile(f, urlsRef))
    );
    previewSetter((prev) => [...prev, ...previews]);

    // Prefill empty design / company / product from Studio package metadata
    // (never overwrite typed values).
    const studioMeta = previews.find((p) => p.studioPackage);
    if (studioMeta) {
      setForm((prev) => {
        const next = { ...prev };
        if (!String(prev.designName || "").trim() && studioMeta.designName) {
          next.designName = studioMeta.designName;
        }
        if (!String(prev.company || "").trim() && studioMeta.customerName) {
          next.company = studioMeta.customerName;
        }
        if (!String(prev.product || "").trim() && studioMeta.product) {
          next.product = studioMeta.product;
        }
        return next;
      });
    }

    // JR Local Presentation PDF → inspect embedded jrco-manifest.json
    const pdfCandidates = files.filter(
      (f) =>
        f &&
        (f.type === "application/pdf" ||
          String(f.name || "").toLowerCase().endsWith(".pdf"))
    );
    if (pdfCandidates.length) {
      setJrPresentationBusy(true);
      try {
        let lastInfo = null;
        for (const pdf of pdfCandidates) {
          const info = await inspectJrPresentationPdf(pdf);
          if (info) lastInfo = info;
        }
        if (lastInfo && Array.isArray(lastInfo.designs) && lastInfo.designs.length) {
          setJrPresentationInfo(lastInfo);
          setJrSelectedDesignId("");
          setJrUsedRasterizedPageFlat(false);
          dropLinkedPrintFromState(null);
          const matchedPdf =
            pdfCandidates.find(
              (f) => String(f.name || "") === String(lastInfo.filename || "")
            ) || pdfCandidates[pdfCandidates.length - 1];
          jrPresentationPdfRef.current = matchedPdf || null;
          // Drop PDF blob previews — user picks a page tile, then we show the flat PNG.
          const jrNames = new Set(
            pdfCandidates.map((f) => String(f.name || "").toLowerCase())
          );
          previewSetter((prev) =>
            prev.filter((p) => {
              const n = String(p.name || "").toLowerCase();
              const isPdf =
                p.type === "application/pdf" || n.endsWith(".pdf");
              if (!isPdf) return true;
              return !jrNames.has(n);
            })
          );
          // Prefill Company Name from PDF stem when empty
          // e.g. "Denver Country Club 2026-11-09.pdf" → "Denver Country Club"
          const stem = String(lastInfo.filename || "")
            .replace(/\.pdf$/i, "")
            .replace(/\s+\d{4}-\d{2}-\d{2}.*$/i, "")
            .replace(/\s+-\s+\d{4}.*$/i, "")
            .trim();
          if (stem) {
            setForm((prev) => {
              if (String(prev.company || "").trim()) return prev;
              const names = Array.isArray(companyNames) ? companyNames : [];
              const lower = stem.toLowerCase();
              const match =
                names.find((c) => String(c).toLowerCase() === lower) ||
                names.find((c) => String(c).toLowerCase().includes(lower)) ||
                names.find((c) => lower.includes(String(c).toLowerCase())) ||
                stem;
              return { ...prev, company: match };
            });
          }
          setJrTilePickerOpen(true);
          // Drop this PDF from Print if it was attached there too.
          setPrintFiles((prev) => {
            const next = prev.filter(
              (f) => !jrNames.has(String(f.name || "").toLowerCase())
            );
            if (prev.length > 0 && next.length === 0) setOrderHasPrint(false);
            return next;
          });
          setPrintPreviews((prev) =>
            prev.filter((p) => !jrNames.has(String(p.name || "").toLowerCase()))
          );
        }
      } catch (err) {
        console.warn("JR presentation inspect failed:", err);
      } finally {
        setJrPresentationBusy(false);
      }
    }
    // Do not clear e.target.value — that breaks HTML required validation on submit
    // even when prodFiles state already has the selected files.
  };

// ─── UPDATED handleSubmit ───────────────────────────────────────
const handleSubmit = async (e) => {
  console.log("🛎️ handleSubmit called");
  console.log("🛎️ isReorder:", form.isReorder);
  e.preventDefault();
  if (batchRunning()) {   // both would ask for the next order number at once
    alert("Your other orders are still going in. Submit this one when they're done.");
    return;
  }

  if (isNeedlepoint) {
    if (needlepointTotalQty(needlepointSizes) < 1) {
      alert("Enter at least one belt size quantity.");
      return;
    }
  } else if (!skipsMaterials) {
    // Unknown materials first — never cover the Add New Material modal
    // with the yellow "Submitting…" overlay (including reorders).
    const missingMat = findMissingMaterial(form, materialsInv, incompleteMaterials);
    if (missingMat) {
      setModalMaterialField({
        type: missingMat.type,
        index: missingMat.index,
      });
      setNewMaterialData(prefillNewMaterialData(missingMat.name, materialInvMeta));
      setIsNewMaterialModalOpen(true);
      return;
    }
  }

  // Show overlay only after the order is actually ready to send
  setIsSubmittingOverlay(true);

  // Reorders skip company/product checks (copied from the original job).
  if (!form.isReorder) {
    // 1) Company check
    const companyLower = form.company.trim().toLowerCase();
    const knownCompanies = companies.map(c => c.value.toLowerCase());
    if (!knownCompanies.includes(companyLower)) {
      setIsSubmittingOverlay(false);  // Hide overlay on validation failure
      setNewCompanyData(dc => ({ ...dc, companyName: form.company }));
      return setIsNewCompanyModalOpen(true);
    }

    // 2) Product check
    let table;
    try {
      const res = await fetch(`${API_ROOT}/table`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Table fetch failed");
      table = await res.json();
    } catch (err) {
      console.error("Could not load Table data:", err);
      setIsSubmittingOverlay(false);  // Hide overlay on validation failure
      alert("Unable to verify product list. Please try again later.");
      return;
    }
    const existingProducts = table
      .map(r => r.Products?.toString().trim().toLowerCase())
      .filter(Boolean);
    const requested = form.product.trim().toLowerCase();
    if (!existingProducts.includes(requested)) {
      setIsSubmittingOverlay(false);  // Hide overlay on validation failure
      setNewProductName(form.product);
      setNewProductData(p => ({ ...p, product: form.product }));
      return setIsNewProductModalOpen(true);
    }
  }

  if (!skipsMaterials) {
    // ── New: ensure any non‑empty Material[i] has form.materialPercents[i] filled ──
    for (let i = 0; i < form.materials.length; i++) {
      const mat = form.materials[i].trim();
      const pct = (form.materialPercents[i] || "").toString().trim();
      if (mat && !pct) {
        setIsSubmittingOverlay(false);  // Hide overlay on validation failure
        alert(`Please enter a percentage for Material ${i+1}.`);
        return;  // stop here and keep the form visible
      }
    }
  }

  // ✅ If everything checks out, submit
  return submitForm();
};


// 🔧 Shared submission logic for normal orders and reorders
const submitForm = async () => {
  window._isSubmittingOrder = true;   // ⛔ pause polling

  console.log("⏳ Waiting for prodFiles to finalize...");
  await new Promise(resolve => setTimeout(resolve, 100));

  console.log("🛎️ submitForm called");

  console.log("🧪 prodFiles right before check:", prodFiles);

  if (orderArt.busy) {
    setIsSubmittingOverlay(false);
    window._isSubmittingOrder = false;
    alert("The layout is still being put on the pattern. Give it a few seconds, then submit again.");
    return;
  }
  if (prodFiles.length === 0 && !form.isReorder && !editingOrderNumber) {
    setIsSubmittingOverlay(false);  // Hide overlay on validation failure
    window._isSubmittingOrder = false;  // Resume polling
    alert("Please select one or more production files.");
    return;
  }
  if (jrPresentationInfo && Array.isArray(jrPresentationInfo.designs) && jrPresentationInfo.designs.length) {
    const designs = jrPresentationInfo.designs;
    const selected =
      designs.find((d) => String(d.designId || "") === String(jrSelectedDesignId || "")) ||
      null;
    if (!jrSelectedDesignId || !selected) {
      setIsSubmittingOverlay(false);
      window._isSubmittingOrder = false;
      alert("Choose which 3D design / page to use for this order.");
      return;
    }
    if (selected.idKind !== "drive" && !jrUsedRasterizedPageFlat) {
      setIsSubmittingOverlay(false);
      window._isSubmittingOrder = false;
      alert(
        selected.error ||
          "That design’s flat PNG is not on Drive yet. Pick the page again to rasterize it from the PDF, or attach a flat PNG under Production Files."
      );
      return;
    }
  }
  if (useOrderShipAddress) {
    const checked = validateOrderShipAddress(orderShipAddressForm);
    if (!checked.ok) {
      setIsSubmittingOverlay(false);
      window._isSubmittingOrder = false;
      setShowOrderShipAddressModal(true);
      alert(checked.message);
      return;
    }
  }

  const fd = new FormData();
  Object.entries(form).forEach(([key, value]) => {
    if (key === "materials") {
      value.forEach(m => fd.append("materials", skipsMaterials ? "" : m));
    } else if (key === "materialPercents") {
      value.forEach(p => fd.append("materialPercents", skipsMaterials ? "" : p));
    } else if (key === "quantity" && isNeedlepoint) {
      fd.append("quantity", String(needlepointTotalQty(needlepointSizes)));
    } else if (
      skipsMaterials &&
      (key === "backMaterial" || key === "furColor" || key === "embBacking")
    ) {
      fd.append(key, "");
    } else {
      fd.append(key, value);
    }
  });
  if (isNeedlepoint) {
    const sizesPayload = {};
    NEEDLEPOINT_BELT_SIZES.forEach((size) => {
      const n = parseInt(String(needlepointSizes[size] || "").trim(), 10);
      if (Number.isFinite(n) && n > 0) sizesPayload[size] = n;
    });
    fd.append("needlepointSizes", JSON.stringify(sizesPayload));
  }

  // 🧵 Add reorderFrom if this is a reorder (not when editing an existing order)
  if (!editingOrderNumber && reorderJob && reorderJob["Order #"]) {
    fd.append("reorderFrom", reorderJob["Order #"]);
  }
  const stampTrueReorder =
    !editingOrderNumber &&
    !!(form.isReorder && trueReorder && isTrueReorderEligible(form, reorderJob));
  fd.append("trueReorder", stampTrueReorder ? "true" : "false");

  console.log("🧪 prodFiles right before check:", prodFiles);

  if (prodFiles.length > 0) {
    prodFiles.forEach((f, i) => {
      const safeFile = new File([f], f.name, { type: f.type || "application/octet-stream" });
      fd.append("prodFiles", safeFile);
      console.log(`📦 Added prodFile[${i}]:`, safeFile.name, safeFile.size, safeFile.type);
    });
  } else if (!form.isReorder && !editingOrderNumber) {
    setIsSubmittingOverlay(false);  // Hide overlay on validation failure
    window._isSubmittingOrder = false;  // Resume polling
    alert("Please select one or more production files.");
    return;
  } else {
    console.warn(
      editingOrderNumber
        ? "⚠️ No new prodFiles on edit — keeping existing photos."
        : "⚠️ No prodFiles but this is reorder, continuing..."
    );
  }

  // 🖨️ Print column: use checkbox (orderHasPrint) so you can submit YES before file is ready
  fd.append("print", orderHasPrint ? "YES" : "NO");
  // Only send Drive design ids — local:/rasterized pages already attached a PNG.
  if (jrSelectedDesignId && !jrUsedRasterizedPageFlat) {
    const selectedDrive =
      (jrPresentationInfo?.designs || []).find(
        (d) => String(d.designId || "") === String(jrSelectedDesignId)
      ) || null;
    if (selectedDrive?.idKind === "drive") {
      fd.append("jrPresentationDesignIds", jrSelectedDesignId);
    }
  }

  if (useOrderShipAddress) {
    const addr = validateOrderShipAddress(orderShipAddressForm).value;
    fd.append("useOrderShipAddress", "1");
    fd.append("orderShipCompany", addr.companyName);
    fd.append("orderShipContact", addr.contactName);
    fd.append("orderShipPhone", addr.phone);
    fd.append("orderShipStreet1", addr.street1);
    fd.append("orderShipStreet2", addr.street2);
    fd.append("orderShipCity", addr.city);
    fd.append("orderShipState", addr.state);
    fd.append("orderShipZip", addr.zip);
  }

  // 🖨️ Append printFiles. A JR presentation PDF stays production-only.
  // The linked print PDF is not uploaded from the browser. Submit sends its
  // Drive id only while that preview is still in the list.
  const jrPdfName = String(jrPresentationInfo?.filename || "").toLowerCase();
  const linkedPrint = printFiles.find(
    (f) => f && f.jrLinkedPrint && f.jrPrintDriveFileId
  );
  if (linkedPrint) {
    fd.append("jrPrintPdfDriveFileId", String(linkedPrint.jrPrintDriveFileId));
    fd.append("jrPrintPdfSha256", String(linkedPrint.jrPrintSha256 || ""));
    fd.append("jrPrintProductType", String(linkedPrint.jrPrintProductType || ""));
  }
  const printFilesToSend = printFiles.filter((f) => {
    if (f && f.jrLinkedPrint) return false;
    const n = String(f?.name || "").toLowerCase();
    if (jrPdfName && n === jrPdfName) return false;
    return true;
  });
  if (printFilesToSend.length > 0) {
    printFilesToSend.forEach((f, i) => {
      const safeFile = new File([f], f.name, { type: f.type || "application/octet-stream" });
      fd.append("printFiles", safeFile);
      console.log(`🖨️ Added printFile[${i}]:`, safeFile.name, safeFile.size, safeFile.type);
    });
  }

  // Log all form data before submitting
  for (let [key, value] of fd.entries()) {
    if (value instanceof File) {
      console.log(`📁 ${key}: File - ${value.name} (${value.size} bytes, ${value.type})`);
    } else {
      console.log(`📄 ${key}: ${value}`);
    }
  }

  // ▶️ Build Preview formula (so the cell shows a thumbnail immediately)
  // Priority:
  // 1) If this is a reorder and we have reorderData.previewUrl → use it
  // 2) Else if you store any Google Drive link in a form field (e.g. form.prodLink) → use it
  //    (Add your own field name if you have one)
  let previewFormula = "";

  if (form.isReorder && reorderData.previewUrl) {
    const id = extractDriveFileId(reorderData.previewUrl);
    previewFormula = id
      ? buildPreviewFormulaFromId(id)
      : buildPreviewFormulaFromUrl(reorderData.previewUrl);
  } else if (form.prodLink) {
    const id = extractDriveFileId(form.prodLink);
    previewFormula = id
      ? buildPreviewFormulaFromId(id)
      : buildPreviewFormulaFromUrl(form.prodLink);
  }

  // If we built a formula, include it in the submission. The backend should write this
  // into the "Preview" column for the new row verbatim (Sheets will render the image).
  if (previewFormula) {
    fd.append("previewFormula", previewFormula);
  }


  if (!fd.has("prodFiles")) {
    console.error("❌ No prodFiles in FormData");
  }

  setIsSubmitting(true);
  // Note: setIsSubmittingOverlay(true) is already set at the start of handleSubmit

  try {
    const baseForSubmit = API_ROOT.replace(/\/api$/, "");
    const submitUrl = process.env.REACT_APP_ORDER_SUBMIT_URL || `${baseForSubmit}/submit`;
    const editUrl = editingOrderNumber
      ? `${API_ROOT}/orders/${encodeURIComponent(editingOrderNumber)}/edit`
      : null;

    const config = {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (e) => {
        const pct = Math.round((e.loaded * 100) / e.total);
        setUploadProgress(pct);
      }
    };

    // ⬇️ keep the response so we can use any returned IDs/fields
    const { data } = await axios.post(editUrl || submitUrl, fd, config);

    let previewFileId =
      extractPrimaryFileIdFromSubmitResponse(data) ||
      (editExistingProdThumbs[0]?.id || null) ||
      extractDriveIdFromAny(reorderData?.previewUrl || "") ||
      extractDriveIdFromAny(form?.prodLink || "") ||
      (lastAcceptedCustomerJob?.previewFileId || null);

    let thumbDataUrl = null;
    if (!previewFileId && prodPreviews.length > 0 && prodPreviews[0]?.url) {
      thumbDataUrl = await compressBlobPreviewToDataUrl(prodPreviews[0].url);
    }

    const { primary: ordPrimary, back: ordBack } = extractOrderNumbersFromSubmitResponse(data);
    const savedOrder =
      ordPrimary ||
      (editingOrderNumber ? String(editingOrderNumber) : null);
    const savedBack =
      ordBack ||
      (editingOrderNumber ? editingBackOrderNumber : "") ||
      "";
    if (stampTrueReorder && savedOrder && reorderJob?.["Order #"]) {
      pingLocalTrueReorderStamp({
        order: savedOrder,
        sourceOrder: reorderJob["Order #"],
        backOrder: savedBack,
      });
    }
    if (!savedOrder) {
      console.warn(
        "[OrderSubmission] Submit succeeded but no order # parsed from response; check backend JSON keys.",
        data
      );
    }
    if (savedOrder) {
      const snap = {
        acceptedAt: new Date().toISOString(),
        orderNumber: savedOrder,
        backOrderNumber: savedBack || "",
        company: String(form.company || "").trim(),
        designName: String(form.designName || "").trim(),
        product: String(form.product || "").trim(),
        quantity: String(form.quantity || "").trim(),
        poNumber: String(form.poNumber || "").trim(),
        ...(previewFileId ? { previewFileId } : {}),
        ...(thumbDataUrl ? { thumbDataUrl } : {}),
      };
      setLastAcceptedCustomerJob(snap);
      saveLastAcceptedCustomerJob(snap);
      if (approvalId && !editingOrderNumber) markApprovalDone(savedOrder);   // Start orders: tick that product off
      // Illustrator / EPS originals go in the order's folder, next to the flat made from them
      const artFiles = orderArt.originals();
      if (artFiles.length) {
        saveOriginals(savedOrder, artFiles).catch((e) => {
          console.warn("Original art:", e);
          alert(`Order ${savedOrder} was saved, but the original Illustrator file wasn't added to its folder: ${e?.response?.data?.error || e?.message || "something went wrong"}.`);
        });
      }
      // Headcover Studio: note on the design (not the order) which order it became, e.g. D1042-C -> #1234
      try {
        const dno = String(jrPresentationInfo?.designNumber || "").trim();
        const sel = (jrPresentationInfo?.designs || []).find((d) => String(d.designId || "") === String(jrSelectedDesignId || ""));
        if (dno && sel?.designLetter && !editingOrderNumber) {
          const fd = new FormData();
          fd.append("letter", sel.designLetter); fd.append("order", String(savedOrder));
          axios.post(`${API_ROOT}/headcover-studio/studio-session/${encodeURIComponent(dno)}/ordered`, fd, { withCredentials: true })
            .catch((e) => console.warn("Studio design not marked ordered (non-blocking):", e));
        }
        // Circle Patch: the laser files (two cut circles, the engraving in a sheet of 6, and the jig and engraving for LightBurn) go in the order's folder
        if (sel?.studio?.spec?.kind === "patch") {
          const common = jrPresentationInfo.studio, no = String(savedOrder);
          (async () => {
            const { patchLaserFiles } = await import("./headcoverStudio/rebuild");
            const files = await patchLaserFiles(common, sel, no), body = new FormData();
            if (!files.length) return;
            files.forEach((f) => body.append("files", f, f.name));
            await axios.post(`${API_ROOT}/headcover-studio/order-laser-files/${encodeURIComponent(no)}`, body, { withCredentials: true });
          })().catch((e) => {
            console.warn("Circle patch laser files:", e);
            alert(`Order ${no} was saved, but its laser files weren't: ${e?.response?.data?.error || e?.message || "something went wrong"}. To try again, edit the order and pick this design again.`);
          });
        }
      } catch (_) {}
    }

    // ⬇️ If backend returns a Drive fileId for the primary production file,
    // write the Preview cell formula immediately (so the sheet shows the thumbnail now).
    if (data?.primaryFileId && (data?.orderNumber ?? data?.order ?? savedOrder)) {
      const f = buildPreviewFormulaFromId(data.primaryFileId);
      try {
        try {
          // Try to get the file id from the formula or from any provided link
          const fromFormula = (f || "").match(/id=([A-Za-z0-9_-]+)/)?.[1]
                          || (f || "").match(/\/file\/d\/([A-Za-z0-9_-]+)/)?.[1];

          // If you have a prod link field, keep as a fallback:
          const fromProdLink = form?.prodLink ? (form.prodLink.match(/id=([A-Za-z0-9_-]+)/)?.[1]
                          || form.prodLink.match(/\/file\/d\/([A-Za-z0-9_-]+)/)?.[1]) : null;

          const fileId = fromFormula || fromProdLink || data.primaryFileId;
          if (fileId) {
            const ordKey = String(data.orderNumber ?? data.order ?? savedOrder ?? "");
            await axios.post(
              `${API_ROOT}/drive/warmThumbnails`,
              { pairs: [ { id: fileId, v: ordKey, sz: "w160" } ] },
              { withCredentials: true }
            );
          }
        } catch (err) {
          console.warn("Thumbnail warm failed (non-blocking):", err);
        }

      } catch (err) {
        console.warn("Could not set Preview formula via API:", err);
      }
    }

    const wasEdit = !!editingOrderNumber;
    setIsSubmittingOverlay(false);
    setSuccessWasEdit(wasEdit);
    setShowSuccessOverlay(true);
    setTimeout(() => {
      setShowSuccessOverlay(false);
      setSuccessWasEdit(false);
    }, 3000);

    clearEditMode();

    // reset
    setForm({
      company: "",
      designName: "",
      quantity: "",
      product: "",
      price: "",
      dueDate: "",
      dateType: "Hard Date",
      shippingType: "UPS",
      salesRep: "",
      poNumber: "",
      materials: ["", "", "", "", ""],
      materialPercents: ["", "", "", "", ""],  // ← add this
      backMaterial: "",
      embBacking: "",
      furColor: "",
      notes: "",
    });
    setNeedlepointSizes(emptyNeedlepointSizes());
    // Clean up blob URLs before clearing arrays to prevent memory leaks
    prodPreviews.forEach((preview) => {
      if (preview?.url) {
        URL.revokeObjectURL(preview.url);
        prodPreviewUrlsRef.current.delete(preview.url);
      }
    });
    printPreviews.forEach((preview) => {
      if (preview?.url) {
        URL.revokeObjectURL(preview.url);
        printPreviewUrlsRef.current.delete(preview.url);
      }
    });
    prodPreviewUrlsRef.current.clear();
    printPreviewUrlsRef.current.clear();
    setProdFiles([]);
    setPrintFiles([]);
    setProdPreviews([]);
    setPrintPreviews([]);
    orderArt.clear();
    setOrderHasPrint(false);
    setJrPresentationInfo(null);
    setJrSelectedDesignId("");
    setJrUsedRasterizedPageFlat(false);
    jrPresentationPdfRef.current = null;
    setTrueReorder(false);
    setUseOrderShipAddress(false);
    setOrderShipAddressForm({
      companyName: "",
      contactName: "",
      phone: "",
      street1: "",
      street2: "",
      city: "",
      state: "",
      zip: "",
    });
  } catch (err) {
    console.error(err);
    alert(err.response?.data?.error || (editingOrderNumber ? "Edit failed" : "Submission failed"));
  } finally {
    setIsSubmitting(false);
    setUploadProgress(0);
    window._isSubmittingOrder = false;   // ✔ resume polling
  }

};


// ─── Save the new company to Google Sheets ─────────────────────
const handleSaveNewCompany = async () => {
  // 1) Validate required fields (everything except streetAddress2)
  const required = [
    "companyName",
    "contactFirstName",
    "contactLastName",
    "contactEmailAddress",
    "streetAddress1",
    "city",
    "state",
    "zipCode",
    "phoneNumber",
  ];
  const errors = {};
  required.forEach((key) => {
    if (!newCompanyData[key]?.trim()) {
      errors[key] = "Required";
    }
  });
  if (Object.keys(errors).length) {
    setNewCompanyErrors(errors);
    return;
  }

  // 2) Call the backend
  try {
    await axios.post(
      `${API_ROOT}/directory`,
      newCompanyData
    );
    alert("Company successfully added");
    // 3) On success, add to local company list so it’s available immediately
    setCompanies((prev) => [
      ...prev,
      { value: newCompanyData.companyName, label: newCompanyData.companyName },
    ]);
    // 4) Fill the form.company with the newly added name
    setForm((prev) => ({ ...prev, company: newCompanyData.companyName }));
    // 5) Close the modal
    setIsNewCompanyModalOpen(false);
    // 6) Clear any past errors
    setNewCompanyErrors({});
    // (You can now click Submit again to finish the order.)
  } catch (err) {
    // Show a general error at the top of the modal
    setNewCompanyErrors({ general: "Failed to save company. Please try again." });
  }
};

  // ─── Save the new material to Google Sheets ───────────────────
  const handleSaveNewMaterial = async () => {
    // validate name, unit, minInv, reorder, cost (vendor is optional; list comes from Material Inventory column K)
    const required = ["materialName", "unit", "minInv", "reorder", "cost"];
    const errors = {};
    required.forEach((k) => {
      if (!newMaterialData[k]?.toString().trim()) errors[k] = "Required";
    });
    if (Object.keys(errors).length) {
      setNewMaterialErrors(errors);
      return;
    }

    setIsSubmittingOverlay(true);
    try {
      const payload = [{ ...newMaterialData }];
      await axios.post(
        `${API_ROOT}/materials`,
        payload,
        { withCredentials: true }
      );
      alert("Material successfully added");

      const savedName = newMaterialData.materialName;
      const savedKey = savedName.trim().toLowerCase();
      const updatedInv = materialsInv.some(
        (m) => String(m || "").trim().toLowerCase() === savedKey
      )
        ? materialsInv
        : [...materialsInv, savedName];
      setMaterialsInv(updatedInv);
      const nextIncomplete = new Set(incompleteMaterials);
      nextIncomplete.delete(savedKey);
      setIncompleteMaterials(nextIncomplete);
      setMaterialInvMeta((prev) => ({
        ...prev,
        [savedKey]: { ...newMaterialData, name: savedName, complete: true },
      }));

      // 2) Update the form field that triggered it
      let nextForm = form;
      if (modalMaterialField?.type === "materials") {
        const mArr = [...form.materials];
        mArr[modalMaterialField.index] = savedName;
        nextForm = { ...form, materials: mArr };
        setForm(nextForm);
      } else if (modalMaterialField?.type === "backMaterial") {
        nextForm = { ...form, backMaterial: savedName };
        setForm(nextForm);
      } else if (modalMaterialField?.type === "furColor") {
        nextForm = { ...form, furColor: savedName };
        setForm(nextForm);
      }

      setNewMaterialErrors({});

      // If another new material is still on the order, keep the modal open for it
      const nextMissing = findMissingMaterial(nextForm, updatedInv, nextIncomplete);
      if (nextMissing) {
        setModalMaterialField({
          type: nextMissing.type,
          index: nextMissing.index,
        });
        setNewMaterialData(prefillNewMaterialData(nextMissing.name, materialInvMeta));
        return;
      }

      setIsNewMaterialModalOpen(false);
    } catch (err) {
      const apiMsg =
        err?.response?.data?.error ||
        err?.response?.data?.message ||
        err?.message;
      setNewMaterialErrors({
        general: apiMsg
          ? `Failed to save material: ${apiMsg}`
          : "Failed to save material. Try again.",
      });
    } finally {
      setIsSubmittingOverlay(false);
    }
  };

  // whenever the order# changes, immediately load it
  useEffect(() => {
    if (reorderData.previousOrder) {
      loadExistingOrder();
    }
  }, [reorderData.previousOrder]);

  useEffect(() => {
    if (reorderJob) {
      setHasStartedLoadingFiles(true);
      console.log("📋 Prefilling form from reorder job:", reorderJob);
      setIsPrefilling(true);
      console.log("🟡 isPrefilling manually set to TRUE");
      console.log("🔍 Keys:", Object.keys(reorderJob));
 
      setForm(prev => ({
        ...prev,
        company: reorderJob["Company Name"] || "",
        designName: reorderJob["Design"] || "",
        quantity: reorderJob["Quantity"] || "",
        product: reorderJob["Product"] || "",
        price: reorderJob["Price"] || "",
        dueDate: "", // force user to select a new one
        dateType: reorderJob["Hard Date/Soft Date"] || "Hard Date",
        shippingType: /local/i.test(
          String(
            reorderJob["Shipping Method"]
            || reorderJob["Shipping Type"]
            || reorderJob["Ship Via"]
            || ""
          )
        )
          ? "Local Delivery"
          : "UPS",
        salesRep:
          reorderJob["REP"] ??
          reorderJob["Sales Rep"] ??
          reorderJob["Referral"] ??
          "",
        poNumber: "",
        notes: reorderJob["Notes"] || "",
        materials: [
          reorderJob["Material1"] || "",
          reorderJob["Material2"] || "",
          reorderJob["Material3"] || "",
          reorderJob["Material4"] || "",
          reorderJob["Material5"] || "",
        ],
        materialPercents: [1, 2, 3, 4, 5].map((n) => {
          const keyNoSpace = `Material${n}%`;
          const keyWithSpace = `Material ${n}%`;
          const keyPercent = `Material${n} Percent`;
          const keySpacePercent = `Material ${n} Percent`;
          const raw =
            reorderJob[keyNoSpace] ??
            reorderJob[keyWithSpace] ??
            reorderJob[keyPercent] ??
            reorderJob[keySpacePercent] ??
            "";
          return raw !== "" && raw !== null && raw !== undefined ? String(raw).trim() : "";
        }),
        backMaterial: reorderJob["Back Material"] || "",
        embBacking: reorderJob["EMB Backing"] || "",  // ✅ this now works with your <select>
        furColor: reorderJob["Fur Color"] || "",
        isReorder: true,
      }));

      const reorderNum = reorderJob["Order #"] || reorderJob.orderNumber;
      if (isNeedlepointProduct(reorderJob["Product"]) && reorderNum) {
        axios
          .get(`${API_ROOT}/needlepoint/order/${encodeURIComponent(reorderNum)}`, {
            withCredentials: true,
          })
          .then((res) => {
            const sizes = res.data?.order?.sizes || {};
            setNeedlepointSizes((prev) => {
              const next = { ...emptyNeedlepointSizes(), ...prev };
              NEEDLEPOINT_BELT_SIZES.forEach((size) => {
                if (sizes[size]) next[size] = String(sizes[size]);
              });
              return next;
            });
          })
          .catch(() => {});
      }

      if (reorderJob["Image"] && reorderJob["Image"].includes("/folders/")) {
        const prodFolderMatch = reorderJob["Image"].match(/\/folders\/([a-zA-Z0-9_-]+)/);
        const prodFolderId = prodFolderMatch ? prodFolderMatch[1] : null;

        if (!prodFolderId) {
          console.warn("❗ Invalid production folder link:", reorderJob["Image"]);
        } else {
          setProdFilesLoading(true);
          fetch(`${API_ROOT}/list-folder-files?folderId=${prodFolderId}`)
            .then(res => res.json())
            .then(async (data) => {
              if (!Array.isArray(data.files)) {
                console.warn("❗ Invalid response from backend for production files:", data);
                setProdFilesLoading(false);
                return;
              }

              const previews = [];
              const files = [];

              for (let fileMeta of data.files) {
                const downloadUrl = `${API_ROOT}/proxy-drive-file?fileId=${fileMeta.id}`;
                try {
                  const blob = await fetch(downloadUrl).then(r => r.blob());
                  const realBlob = blob.slice(0, blob.size, blob.type);
                  const file = new File([realBlob], fileMeta.name, {
                    type: realBlob.type || "application/octet-stream",
                  });

                  files.push(file);
                  const url = URL.createObjectURL(blob);
                  prodPreviewUrlsRef.current.add(url); // Track URL for cleanup
                  previews.push({
                    url,
                    type: blob.type,
                    name: fileMeta.name,
                  });
                } catch (err) {
                  console.error("❌ Failed to download production file:", fileMeta.name, err);
                }
              }
              setProdPreviews(previews);
              setProdFiles(files);
              setProdFilesLoading(false);
              setTimeout(() => {
                console.log("✅ Prod files set after reorder:", files);
              }, 0);
            })
            .catch(err => {
              console.error("❌ Failed to list production folder contents:", err);
              setProdFilesLoading(false);
            });
        }
      } else if (reorderJob["Image"] && reorderJob["Image"].includes("drive.google.com/file")) {
        const fileIdMatch = reorderJob["Image"].match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
        const fileId = fileIdMatch ? fileIdMatch[1] : null;

        if (!fileId) {
          console.warn("❗ Invalid production file link:", reorderJob["Image"]);
        } else {
          setProdFilesLoading(true);
          fetch(`${API_ROOT}/drive-file-metadata?fileId=${fileId}`)
            .then(res => res.json())
            .then(meta => {
              const filename = meta?.name || "Production File";
              const downloadUrl = `${API_ROOT}/proxy-drive-file?fileId=${fileId}`;
              return fetch(downloadUrl)
                .then(r => r.blob())
                .then(blob => {
                  const realBlob = blob.slice(0, blob.size, blob.type);
                  const file = new File([realBlob], filename, {
                    type: realBlob.type || "application/octet-stream",
                  });

                  const wrappedFile = new File([blob], filename, {
                    type: blob.type || "application/octet-stream",
                  });

                  const url = URL.createObjectURL(blob);
                  prodPreviewUrlsRef.current.add(url); // Track URL for cleanup
                  setProdFiles([wrappedFile]);
                  setProdPreviews([{
                    url,
                    type: blob.type,
                    name: filename,
                  }]);
                  setProdFilesLoading(false);

                  setTimeout(() => {
                    console.log("✅ Prod files set (single):", wrappedFile);
                  }, 0);
                });
            })
            .catch(err => {
              console.error("❌ Failed to fetch or download single production file:", err);
              setProdFilesLoading(false);
            });
        }
      } else {
        setProdFilesLoading(false);
      }

      if (reorderJob["Print Files"] && reorderJob["Print Files"].includes("/folders/")) {
        const folderUrl = reorderJob["Print Files"];
        const match = folderUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/);
        const folderId = match ? match[1] : null;

        if (!folderId) {
          console.warn("❗ Invalid folder link:", folderUrl);
          setPrintFilesLoading(false);
          return;
        }

        setPrintFilesLoading(true);
        fetch(`${API_ROOT}/list-folder-files?folderId=${folderId}`)
          .then(res => res.json())
          .then(async (data) => {
            if (!Array.isArray(data.files)) {
              console.warn("❗ Invalid response from backend for folder contents", data);
              setPrintFilesLoading(false);
              return;
            }

            const previews = [];
            const files = [];

            for (let fileMeta of data.files) {
              const downloadUrl = `${API_ROOT}/proxy-drive-file?fileId=${fileMeta.id}`;

              try {
                const blob = await fetch(downloadUrl).then(r => r.blob());

                const file = new File([blob], fileMeta.name, {
                  type: blob.type || "application/octet-stream",
                });

                files.push(file);
                const url = URL.createObjectURL(blob);
                printPreviewUrlsRef.current.add(url); // Track URL for cleanup
                previews.push({
                  url,
                  type: blob.type,
                  name: fileMeta.name,
                });
              } catch (err) {
                console.error("❌ Failed to download print file:", fileMeta.name, err);
              }
            }

            setPrintFiles(files);
            setPrintPreviews(previews);
            if (files.length > 0) setOrderHasPrint(true);
            setPrintFilesLoading(false);
          })
          .catch(err => {
            console.error("❌ Failed to list folder contents:", err);
            setPrintFilesLoading(false);
          });
      } else {
        console.warn("❗ Skipping print file fetch — no folder link:", reorderJob["Print Files"]);
        setPrintFilesLoading(false);
        console.log("🟢 Print file loading finished");
      }
    }
  }, [reorderJob]);

  // Prefill from Design Portal (or any deep link): /order?company=&product=&quantity=&designName=
  useEffect(() => {
    if (reorderJob) return;
    const params = new URLSearchParams(location.search || "");
    const company = (params.get("company") || "").trim();
    const product = (params.get("product") || "").trim();
    const quantity = (params.get("quantity") || "").trim();
    const designName = (
      params.get("designName") ||
      params.get("design") ||
      ""
    ).trim();
    const notes = (params.get("notes") || "").trim();
    const material = (params.get("material") || "").trim();
    if (!company && !product && !quantity && !designName && !notes && !material) {
      return;
    }
    setForm((prev) => ({
      ...prev,
      ...(company ? { company } : {}),
      ...(product ? { product } : {}),
      ...(quantity ? { quantity } : {}),
      ...(designName ? { designName } : {}),
      ...(notes ? { notes } : {}),
      ...(material
        ? { materials: [material, "", "", "", ""] }
        : {}),
    }));
  }, [location.search, reorderJob]);

  useEffect(() => {
    if (hasStartedLoadingFiles && !prodFilesLoading && !printFilesLoading) {
      setTimeout(() => {
        setIsPrefilling(false);
      }, 300);
    }
  }, [hasStartedLoadingFiles, prodFilesLoading, printFilesLoading]);

  return (
    <>
      {/* Last submitted order — production preview thumbnail + summary; sticky when scrolling */}
      <div
        role="region"
        aria-label="Last submitted production order"
        style={{
          position: "sticky",
          top: 4,
          zIndex: 900,
          display: "flex",
          alignItems: "center",
          gap: 10,
          minHeight: 34,
          padding: "4px 12px",
          margin: "0 0 8px 0",
          border: "1px solid #e5e7eb",
          borderRadius: 6,
          background: "#fff",
          boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
          fontSize: 12,
          whiteSpace: "nowrap",
          overflowX: "auto",
        }}
        title={
          lastAcceptedCustomerJob
            ? "Most recent job submitted from this page (saved in this browser)"
            : "Submit an order once to see the last job # here"
        }
      >
        {lastAcceptedCustomerJob ? (
          <>
            {!lastJobThumbFailed &&
              (lastAcceptedCustomerJob.previewFileId || lastAcceptedCustomerJob.thumbDataUrl) && (
                <img
                  alt="Production file preview for last submitted order"
                  src={
                    lastAcceptedCustomerJob.previewFileId
                      ? driveThumbnailSrc(lastAcceptedCustomerJob.previewFileId)
                      : lastAcceptedCustomerJob.thumbDataUrl
                  }
                  onError={() => setLastJobThumbFailed(true)}
                  style={{
                    width: 48,
                    height: 48,
                    objectFit: "contain",
                    borderRadius: 6,
                    border: "1px solid #e5e7eb",
                    flexShrink: 0,
                    background: "#f3f4f6",
                  }}
                />
              )}
            <span style={{ color: "#111827", fontWeight: 700, flexShrink: 0 }}>
              #{lastAcceptedCustomerJob.orderNumber}
              {lastAcceptedCustomerJob.backOrderNumber
                ? ` · #${lastAcceptedCustomerJob.backOrderNumber}`
                : ""}
            </span>
            <span style={{ color: "#6b7280", flexShrink: 0 }}>
              {lastAcceptedCustomerJob.company || "—"}
            </span>
            <span style={{ color: "#4b5563" }}>
              {lastAcceptedCustomerJob.designName
                ? `${lastAcceptedCustomerJob.designName} · `
                : ""}
              {lastAcceptedCustomerJob.product || "—"}
              {lastAcceptedCustomerJob.quantity
                ? ` · qty ${lastAcceptedCustomerJob.quantity}`
                : ""}
              {lastAcceptedCustomerJob.poNumber
                ? ` · PO # ${lastAcceptedCustomerJob.poNumber}`
                : ""}
            </span>
            <span style={{ color: "#9ca3af", marginLeft: "auto", flexShrink: 0 }}>
              {(() => {
                const ms = Date.parse(lastAcceptedCustomerJob.acceptedAt || "");
                return Number.isFinite(ms) ? new Date(ms).toLocaleString() : "";
              })()}
            </span>
            <button
              type="button"
              onClick={handleReorderLastJob}
              disabled={reorderingLastJob || loadingEditJob}
              style={{
                flexShrink: 0,
                padding: "4px 10px",
                fontSize: 11,
                fontWeight: 600,
                background: reorderingLastJob ? "#93c5fd" : "#007bff",
                color: "#fff",
                border: "none",
                borderRadius: 4,
                cursor: reorderingLastJob ? "wait" : "pointer",
              }}
              title="Prefill the form from this job (same as Reorder Previous Job)"
            >
              {reorderingLastJob ? "Loading…" : "Reorder"}
            </button>
          </>
        ) : (
          <span style={{ color: "#9ca3af", fontSize: 11 }}>
            No submission recorded in this browser yet — after you submit, order # and details appear here.
          </span>
        )}
      </div>
      {isLoadingCatalog && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(255, 255, 0, 0.35)", // transparent yellow
            backdropFilter: "blur(1px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
            pointerEvents: "none", // overlay blocks clicks visually but doesn't steal them
          }}
          aria-live="polite"
          aria-busy="true"
        >
          <div
            style={{
              padding: "16px 24px",
              borderRadius: 16,
              background: "rgba(255,255,255,0.85)",
              boxShadow: "0 8px 30px rgba(0,0,0,0.2)",
              fontSize: 18,
              fontWeight: 600,
            }}
          >
            {getLoadingMessage()}
          </div>
        </div>
      )}

      {editingOrderNumber && (
        <div
          role="status"
          style={{
            position: "sticky",
            top: 42,
            zIndex: 890,
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            padding: "8px 12px",
            margin: "0 0 10px 0",
            border: "1px solid #f59e0b",
            borderRadius: 6,
            background: "#fffbeb",
            color: "#92400e",
            fontSize: 13,
          }}
        >
          <strong>Editing order #{editingOrderNumber}</strong>
          {editingBackOrderNumber ? (
            <span>(paired #{editingBackOrderNumber})</span>
          ) : null}
          <span style={{ color: "#a16207" }}>
            Update the form (including photos), then Save Changes — the existing
            Google Sheets row, Image, and Preview thumbnail are updated.
          </span>
          <button
            type="button"
            onClick={() => {
              clearEditMode();
              setForm({
                company: "",
                designName: "",
                quantity: "",
                product: "",
                price: "",
                dueDate: "",
                dateType: "Hard Date",
                shippingType: "UPS",
                salesRep: "",
                poNumber: "",
                materials: ["", "", "", "", ""],
                materialPercents: ["", "", "", "", ""],
                backMaterial: "",
                embBacking: "Cut Away",
                furColor: "",
                notes: "",
              });
              setNeedlepointSizes(emptyNeedlepointSizes());
              setProdFiles([]);
              setPrintFiles([]);
              setProdPreviews([]);
              setPrintPreviews([]);
              setOrderHasPrint(false);
            }}
            style={{
              marginLeft: "auto",
              padding: "4px 10px",
              fontSize: 12,
              fontWeight: 600,
              border: "1px solid #d97706",
              borderRadius: 4,
              background: "#fff",
              color: "#92400e",
              cursor: "pointer",
            }}
          >
            Cancel edit
          </button>
        </div>
      )}

      {showEditOrderPicker && (
        <div
          className="ms-dialog-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.45)",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "center",
            zIndex: 10050,
            padding: "2rem 1rem",
            overflowY: "auto",
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditOrderPicker();
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 10,
              width: "min(720px, 100%)",
              padding: "1.25rem 1.5rem",
              boxShadow: "0 16px 40px rgba(0,0,0,0.25)",
            }}
          >
            <h2 style={{ marginTop: 0, marginBottom: "0.35rem" }}>
              Edit Order
            </h2>
            <p style={{ marginTop: 0, color: "#4b5563", fontSize: 14 }}>
              Search by company, then click <strong>Edit Order</strong> on an
              open job. It loads into the form below — Save Changes updates that
              Google Sheets row (including new images / thumbnails).
            </p>
            <input
              list="os-edit-order-company-list"
              value={editPickerCompany}
              onChange={handleEditPickerCompanyChange}
              placeholder="Start typing a company..."
              autoFocus
              style={{ width: "100%", maxWidth: 360, padding: "0.5rem", fontSize: "1rem" }}
            />
            <datalist id="os-edit-order-company-list">
              {companies.map((c) => (
                <option key={c.value} value={c.value} />
              ))}
            </datalist>
            {editPickerLoading && (
              <p style={{ marginTop: "0.75rem", color: "#6b7280" }}>
                Loading open orders…
              </p>
            )}
            {!editPickerLoading &&
              editPickerCompany &&
              companies.some((c) => c.value === editPickerCompany) &&
              editPickerJobs.length === 0 && (
                <p style={{ marginTop: "0.75rem", color: "#6b7280" }}>
                  No open (non-complete) orders for this company.
                </p>
              )}
            <div style={{ marginTop: "1rem", maxHeight: "55vh", overflowY: "auto" }}>
              {editPickerJobs.map((job, idx) => {
                const id = orderIdFromJob(job);
                return (
                  <button
                    key={`${id}-${idx}`}
                    type="button"
                    disabled={loadingEditJob}
                    onClick={() => handleSelectJobToEdit(job)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      width: "100%",
                      textAlign: "left",
                      border: "1px solid #d1d5db",
                      padding: "0.75rem",
                      borderRadius: 8,
                      marginBottom: "0.65rem",
                      gap: "0.85rem",
                      background: "#fff",
                      cursor: loadingEditJob ? "wait" : "pointer",
                    }}
                  >
                    <img
                      src={job.image || ""}
                      alt=""
                      style={{
                        width: 56,
                        height: 56,
                        objectFit: "cover",
                        borderRadius: 6,
                        background: "#f3f4f6",
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0, fontSize: 14 }}>
                      <strong>{job.Design || "(No Design)"}</strong>
                      {" — "}
                      {job.Product || "?"}
                      <br />
                      Order #{id || "?"} · Qty {job.Quantity ?? "?"} · Due{" "}
                      {job["Due Date"] || "?"}
                      {job["PO #"] || job.PO ? (
                        <>
                          {" "}
                          · PO # {job["PO #"] || job.PO}
                        </>
                      ) : null}
                      <br />
                      <span style={{ color: "#6b7280", fontSize: 12 }}>
                        {job.Stage || job.Status || "Open"}
                      </span>
                    </div>
                    <span
                      style={{
                        flexShrink: 0,
                        padding: "4px 10px",
                        fontSize: 12,
                        fontWeight: 600,
                        background: "#d97706",
                        color: "#fff",
                        borderRadius: 4,
                      }}
                    >
                      Edit Order
                    </span>
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
              <button
                type="button"
                onClick={closeEditOrderPicker}
                style={{ padding: "0.45rem 0.9rem" }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {isSubmittingOverlay && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "100vw",
          height: "100vh",
          backgroundColor: "rgba(255, 255, 0, 0.2)",
          zIndex: 9999,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          fontSize: "2rem",
          fontWeight: "bold",
          color: "#555",
        }}>
          {editingOrderNumber ? "🛠️ Saving order changes…" : "🛠️ Submitting order..."}
        </div>
      )}

      {showSuccessOverlay && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "100vw",
          height: "100vh",
          backgroundColor: "rgba(0, 255, 0, 0.2)",
          zIndex: 9999,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          fontSize: "2rem",
          fontWeight: "bold",
          color: "#1a3e1a",
        }}>
          {successWasEdit ? "✅ Order updated!" : "✅ Order submitted!"}
        </div>
      )}
      {/* ─── Company Modal ───────────────────────────────────── */}
      {isNewCompanyModalOpen && (
        <div
          className="ms-dialog-overlay"
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              background: "#fff",
              padding: "1.5rem",
              borderRadius: "0.5rem",
              width: "500px",
              maxHeight: "90%",
              overflowY: "auto",
            }}
          >
            <h2 style={{ marginTop: 0 }}>Add New Company</h2>
            {newCompanyErrors.general && (
              <div style={{ color: "red", marginBottom: "0.5rem" }}>
                {newCompanyErrors.general}
              </div>
            )}
            {[
              { key: 'companyName', label: 'Company Name' },
              { key: 'contactFirstName', label: 'Contact First Name' },
              { key: 'contactLastName', label: 'Contact Last Name' },
              { key: 'contactEmailAddress', label: 'Contact Email Address' },
              { key: 'streetAddress1', label: 'Street Address 1' },
              { key: 'streetAddress2', label: 'Street Address 2' },
              { key: 'city', label: 'City' },
              { key: 'state', label: 'State' },
              { key: 'zipCode', label: 'Zip Code' },
              { key: 'phoneNumber', label: 'Phone Number' },
            ].map(({ key, label }) => (
              <div key={key} style={{ marginBottom: '0.75rem' }}>
                <label style={{ display: 'block', fontSize: '0.9rem' }}>
                  {label}
                </label>
                <input
                  name={key}
                  value={newCompanyData[key]}
                  onChange={handleNewCompanyChange}
                  style={{
                    width: '100%',
                    padding: '0.4rem',
                    fontSize: '0.9rem',
                    border: newCompanyErrors[key]
                      ? '1px solid red'
                      : '1px solid #ccc',
                    borderRadius: '0.25rem',
                  }}
                  required={key !== 'streetAddress2'}
                />
                {newCompanyErrors[key] && (
                  <div style={{ color: 'red', fontSize: '0.8rem' }}>
                    {newCompanyErrors[key]}
                  </div>
                )}
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => setIsNewCompanyModalOpen(false)}
                style={{ padding: '0.5rem 1rem' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveNewCompany}
                style={{ padding: '0.5rem 1rem' }}
              >
                Save Company
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Material Modal */}
      {isNewMaterialModalOpen && (
        <div
          className="ms-dialog-overlay"
          style={{
            position: "fixed",
            top: 0, left: 0,
            width: "100%", height: "100%",
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "center",
            zIndex: 10050,
          }}
        >
          <div
            style={{
              background: "#fff",
              padding: "1.5rem",
              borderRadius: "0.5rem",
              width: "400px",
              maxHeight: "90%",
              overflowY: "auto",
            }}
          >
            <h2 style={{ marginTop: 0 }}>Add New Material</h2>
            {newMaterialErrors.general && (
              <div style={{ color: "red", marginBottom: "0.5rem" }}>
                {newMaterialErrors.general}
              </div>
            )}
            {/* Material Name */}
            <div style={{ marginBottom: "0.75rem" }}>
              <label>Material Name*<br/>
                <input
                  name="materialName"
                  value={newMaterialData.materialName}
                  onChange={handleNewMaterialChange}
                  style={{
                    width: "100%",
                    padding: "0.4rem",
                    border: newMaterialErrors.materialName
                      ? "1px solid red"
                      : "1px solid #ccc",
                    borderRadius: "0.25rem",
                  }}
                />
              </label>
              {newMaterialErrors.materialName && (
                <div style={{ color: "red", fontSize: "0.8rem" }}>
                  {newMaterialErrors.materialName}
                </div>
              )}
            </div>
            {/* Unit */}
            <div style={{ marginBottom: "0.75rem" }}>
              <label>Unit*<br/>
                <select
                  name="unit"
                  value={newMaterialData.unit}
                  onChange={handleNewMaterialChange}
                  style={{
                    width: "100%",
                    padding: "0.4rem",
                    border: newMaterialErrors.unit
                      ? "1px solid red"
                      : "1px solid #ccc",
                    borderRadius: "0.25rem",
                  }}
                >
                  <option value="">Select unit…</option>
                  <option value="Yards">Yards</option>
                  <option value="Sqft">Sqft</option>
                </select>
              </label>
              {newMaterialErrors.unit && (
                <div style={{ color: "red", fontSize: "0.8rem" }}>
                  {newMaterialErrors.unit}
                </div>
              )}
            </div>
            {/* Min. Inv. */}
            <div style={{ marginBottom: "0.75rem" }}>
              <label>Min. Inv.*<br/>
                <input
                  type="number"
                  name="minInv"
                  value={newMaterialData.minInv}
                  onChange={handleNewMaterialChange}
                  style={{
                    width: "100%",
                    padding: "0.4rem",
                    border: newMaterialErrors.minInv
                      ? "1px solid red"
                      : "1px solid #ccc",
                    borderRadius: "0.25rem",
                  }}
                />
              </label>
              {newMaterialErrors.minInv && (
                <div style={{ color: "red", fontSize: "0.8rem" }}>
                  {newMaterialErrors.minInv}
                </div>
              )}
            </div>
            {/* Reorder */}
            <div style={{ marginBottom: "0.75rem" }}>
              <label>Reorder Point*<br/>
                <input
                  type="number"
                  name="reorder"
                  value={newMaterialData.reorder}
                  onChange={handleNewMaterialChange}
                  style={{
                    width: "100%",
                    padding: "0.4rem",
                    border: newMaterialErrors.reorder
                      ? "1px solid red"
                      : "1px solid #ccc",
                    borderRadius: "0.25rem",
                  }}
                />
              </label>
              {newMaterialErrors.reorder && (
                <div style={{ color: "red", fontSize: "0.8rem" }}>
                  {newMaterialErrors.reorder}
                </div>
              )}
            </div>
            {/* Cost */}
            <div style={{ marginBottom: "0.75rem" }}>
              <label>Cost*<br/>
                <input
                  type="number"
                  step="0.01"
                  name="cost"
                  value={newMaterialData.cost}
                  onChange={handleNewMaterialChange}
                  style={{
                    width: "100%",
                    padding: "0.4rem",
                    border: newMaterialErrors.cost
                      ? "1px solid red"
                      : "1px solid #ccc",
                    borderRadius: "0.25rem",
                  }}
                />
              </label>
              {newMaterialErrors.cost && (
                <div style={{ color: "red", fontSize: "0.8rem" }}>
                  {newMaterialErrors.cost}
                </div>
              )}
            </div>
            {/* Vendor (optional; list from Material Inventory column K when /vendors is available) */}
            <div style={{ marginBottom: "0.75rem" }}>
              <label>Vendor (optional)<br/>
                <input
                  type="text"
                  name="vendor"
                  list="new-material-vendor-list"
                  value={newMaterialData.vendor}
                  onChange={handleNewMaterialChange}
                  placeholder={vendorsList.length ? "Select or type vendor…" : "Type vendor (e.g. from Material Inventory column K)…"}
                  style={{
                    width: "100%",
                    padding: "0.4rem",
                    border: newMaterialErrors.vendor
                      ? "1px solid red"
                      : "1px solid #ccc",
                    borderRadius: "0.25rem",
                  }}
                />
                <datalist id="new-material-vendor-list">
                  {vendorsList.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </label>
              {newMaterialErrors.vendor && (
                <div style={{ color: "red", fontSize: "0.8rem" }}>
                  {newMaterialErrors.vendor}
                </div>
              )}
            </div>
            {/* Color */}
            <div style={{ marginBottom: "0.75rem" }}>
              <label>Color*<br/>
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <input
                    type="color"
                    name="color"
                    value={newMaterialData.color && /^#[0-9A-Fa-f]{6}$/.test(newMaterialData.color) ? newMaterialData.color : "#000000"}
                    onChange={handleNewMaterialChange}
                    style={{
                      width: "60px",
                      height: "40px",
                      padding: "0",
                      border: newMaterialErrors.color
                        ? "1px solid red"
                        : "1px solid #ccc",
                      borderRadius: "0.25rem",
                      cursor: "pointer",
                    }}
                  />
                  <input
                    type="text"
                    name="color"
                    value={newMaterialData.color || ""}
                    onChange={handleNewMaterialChange}
                    placeholder="#000000"
                    style={{
                      flex: 1,
                      padding: "0.4rem",
                      border: newMaterialErrors.color
                        ? "1px solid red"
                        : "1px solid #ccc",
                      borderRadius: "0.25rem",
                    }}
                  />
                </div>
              </label>
              {newMaterialErrors.color && (
                <div style={{ color: "red", fontSize: "0.8rem" }}>
                  {newMaterialErrors.color}
                </div>
              )}
            </div>
            {/* Modal buttons */}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
              <button
                type="button"
                onClick={() => setIsNewMaterialModalOpen(false)}
                style={{ padding: "0.5rem 1rem" }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveNewMaterial}
                style={{ padding: "0.5rem 1rem" }}
              >
                Save Material
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ─── New Product Modal ───────────────────────────────────────── */}
      {isNewProductModalOpen && newProductName && (
        <div
          className="ms-dialog-overlay"
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              background: "#fff",
              padding: "1.5rem",
              borderRadius: "0.5rem",
              width: "600px",
              maxHeight: "90%",
              overflowY: "auto",
            }}
          >
            <h2 style={{ marginTop: 0 }}>
              New Product: {newProductData.product}
            </h2>

            {/* 4-column grid */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(4, 1fr)",    // ← equal-width columns
                columnGap: "1rem",                        // horizontal gap
                rowGap: "0.5rem",                         // vertical gap between rows
                alignItems:     "start",    // ← top-aligns all columns
                justifyItems:   "start",    // ← ensures each column starts flush left
              }}
            >
              {/* Column 1: Print Time & Magnets */}
              <div style={{
                display:        "grid",
                gridTemplateColumns: "max-content 4ch",
                columnGap:      "0.5ch",
                rowGap:         "0.5rem",
                alignSelf:      "start"
              }}>
                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  Print Time (min)
                </label>
                <input
                  name="printTime"
                  type="number"
                  value={newProductData.printTime || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  N Magnets
                </label>
                <input
                  name="magnetN"
                  type="number"
                  value={newProductData.magnetN || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  S Magnets
                </label>
                <input
                  name="magnetS"
                  type="number"
                  value={newProductData.magnetS || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />
              </div>

              {/* Column 2: Foam & Elastic */}
              <div style={{
                display:        "grid",
                gridTemplateColumns: "max-content 4ch",
                columnGap:      "0.5ch",
                rowGap:         "0.5rem",
                alignSelf:      "start"
              }}>
                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  ½" Foam
                </label>
                <input
                  name="foamHalf"
                  type="number"
                  value={newProductData.foamHalf || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  ⅜" Foam
                </label>
                <input
                  name="foam38"
                  type="number"
                  value={newProductData.foam38 || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  ¼" Foam
                </label>
                <input
                  name="foam14"
                  type="number"
                  value={newProductData.foam14 || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  ⅛" Foam
                </label>
                <input
                  name="foam18"
                  type="number"
                  value={newProductData.foam18 || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  ½" Elastic (in)
                </label>
                <input
                  name="elasticHalf"
                  type="number"
                  value={newProductData.elasticHalf || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />
              </div>

              {/* Column 3: Dimensions */}
              <div style={{
                display:        "grid",
                gridTemplateColumns: "max-content 4ch",
                columnGap:      "0.5ch",
                rowGap:         "0.5rem",
                alignSelf:      "start"
              }}>
                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  Length (in)
                </label>
                <input
                  name="length"
                  type="number"
                  value={newProductData.length || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  Width (in)
                </label>
                <input
                  name="width"
                  type="number"
                  value={newProductData.width || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  Depth (in)
                </label>
                <input
                  name="depth"
                  type="number"
                  value={newProductData.depth || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />
              </div>

              {/* Column 4: Pouch-Specific */}
              <div style={{
                display:        "grid",
                gridTemplateColumns: "max-content 4ch",
                columnGap:      "0.5ch",
                rowGap:         "0.5rem",
                alignSelf:      "start"
              }}>
                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  1/4" Black Grommets
                </label>
                <input
                  name="blackGrommets"
                  type="number"
                  value={newProductData.blackGrommets || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  Paracord (ft)
                </label>
                <input
                  name="paracordFt"
                  type="number"
                  value={newProductData.paracordFt || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />

                <label style={{ fontSize:"0.85rem", whiteSpace:"nowrap" }}>
                  Cord Stoppers
                </label>
                <input
                  name="cordStoppers"
                  type="number"
                  value={newProductData.cordStoppers || ""}
                  onChange={handleNewProductChange}
                  required
                  style={{ width:"4ch", padding:"0.25rem", fontSize:"0.85rem" }}
                />
              </div>
            </div>
            {/* end grid */}

            {/* Buttons inside white box */}
            <div style={{ textAlign: "right", marginTop: "1rem" }}>
              <button
                type="button"
                onClick={() => {
                  if (modalSubmitting) return;
                  setIsNewProductModalOpen(false);
                  setNewProductName("");
                }}
                style={{ marginRight: "0.5rem", padding: "0.5rem 1rem" }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={modalSubmitting}
                onClick={async () => {
                  if (modalSubmitting) return;
                  setModalSubmitting(true);
                  const {
                    product,
                    printTime,
                    foamHalf,
                    foam38,
                    foam14,
                    foam18,
                    magnetN,
                    magnetS,
                    elasticHalf,
                    length,
                    width,
                    depth,
                    blackGrommets,
                    paracordFt,
                    cordStoppers,
                  } = newProductData;
                  const volume = length * width * depth;
                  const perYard = Math.floor((36 / length) * (55 / width));
                  const tablePayload = {
                    product,
                    printTime,
                    perYard,
                    foamHalf,
                    foam38,
                    foam14,
                    foam18,
                    magnetN,
                    magnetS,
                    elasticHalf,
                    volume,
                    blackGrommets,
                    paracordFt,
                    cordStoppers,
                  };
                  try {
                    await axios.post(
                      `${API_ROOT}/table`,
                      tablePayload,
                      { withCredentials: true }
                    );
                    alert("Product successfully added");
                    setProducts(prev => [...prev, newProductData.product]);

                    setForm(prev => ({ ...prev, product: newProductData.product }));
                    setIsNewProductModalOpen(false);
                    setNewProductName("");
                  } catch (err) {
                    console.error("Modal workflow error:", err);
                    alert("Failed to add product. Check console.");
                  } finally {
                    setModalSubmitting(false);
                  }
                }}
                style={{ padding: "0.5rem 1rem" }}
              >
                {modalSubmitting ? "Adding…" : "Add"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Loading bar */}
      {isSubmitting && (
        <progress className="upload-progress"
          max="100"
          value={uploadProgress}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "8px",
            appearance: "none",
            WebkitAppearance: "none"
          }}
        />
      )}
      {isPrefilling && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "100vw",
          height: "100vh",
          backgroundColor: "rgba(255, 255, 150, 0.3)",
          zIndex: 9999,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: "1.5rem",
          fontWeight: "bold",
          color: "#444"
        }}>
          🔄 Loading previous order files...
        </div>
      )}

      {approvalId ? (
        <div style={{ border: "2px solid #2f6b3a", borderRadius: 8, padding: 12, margin: "0 0 12px", background: "#f4faf5" }}>
          <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>
            Approved order{approval ? `: ${approval.company}, ${approval.designNo}` : ""}
          </div>
          {!approval && !approvalErr ? <div style={{ fontSize: "0.9rem", color: "#4b5563" }}>Loading the approval…</div> : null}
          {approval ? (
            <>
              <div style={{ fontSize: "0.9rem", color: "#4b5563", marginTop: 2 }}>
                {approval.approvedBy ? `Approved by ${approval.approvedBy}. ` : ""}
                {approval.neededBy ? `Needed by ${approval.neededBy}${approval.reason ? ` for ${approval.reason}` : ""}. ` : ""}
                Each product is its own order: pick one, check the form, then submit.
              </div>
              {approval.note ? <div style={{ fontSize: "0.9rem", marginTop: 4 }}>Their note: "{approval.note}"</div> : null}
              {approval.status === "open" ? (
                <BatchOrders approval={approval} info={approvalInfo} products={products} materialsInv={materialsInv} incompleteMaterials={incompleteMaterials}
                  companies={companyNames} salesReps={salesReps} customerReps={customerReps} matchProduct={matchProductFromPresentation} matchInventory={matchInventoryName}
                  keyOf={approvalKey} onDone={() => setApprovalDone(readDone(approvalId))} />
              ) : null}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                {approval.lines.map((l) => {
                  const k = approvalKey(l), done = approvalDone[k];
                  return (
                    <button type="button" key={k} disabled={!!approvalBusy} onClick={() => startApprovalLine(l)}
                      style={{ padding: "8px 12px", borderRadius: 6, cursor: "pointer", textAlign: "left", lineHeight: 1.35,
                        border: k === approvalLine ? "2px solid #111" : "1px solid #b9c7bb", background: done ? "#dfeee2" : "#fff" }}>
                      {l.picUrl ? <img src={l.picUrl} alt="" style={{ display: "block", width: 150, height: 100, objectFit: "contain", background: "#fff", marginBottom: 4 }} /> : null}
                      <b>{done ? "✓ " : ""}{l.letter} {l.design}</b>
                      <br />
                      {l.product}, {l.qty}{done ? ` (order ${done})` : ""}
                    </button>
                  );
                })}
                <div style={{ marginLeft: "auto", alignSelf: "center", textAlign: "right" }}>
                  {approval.status === "open" ? (
                    <button type="button" onClick={clearApproval}
                      style={{ padding: "10px 16px", borderRadius: 6, border: "none", background: "#2f6b3a", color: "#fff", fontWeight: 700, cursor: "pointer" }}>
                      All jobs entered
                    </button>
                  ) : (
                    <div style={{ fontWeight: 600, color: "#2f6b3a" }}>Cleared from your portal inbox</div>
                  )}
                </div>
              </div>
              {(() => {   // what they approved, big, while that order is being entered
                const l = approval.lines.find((x) => approvalKey(x) === approvalLine);
                return l && l.picUrl ? (
                  <a href={l.picUrl} target="_blank" rel="noreferrer" title="Open full size" style={{ display: "block", marginTop: 10 }}>
                    <img src={l.picUrl} alt={`${l.design} on a ${l.product}, as approved`} style={{ width: "100%", maxWidth: 640, background: "#fff", border: "1px solid #dfe6e0", borderRadius: 6 }} />
                  </a>
                ) : null;
              })()}
              {approval.notOrdered && approval.notOrdered.length ? (
                <div style={{ fontSize: "0.85rem", color: "#7a4a1f", marginTop: 8 }}>
                  Not ordered yet, they asked for changes: {approval.notOrdered.map((x) => `${x.letter} ${x.product}${x.note ? ` ("${x.note}")` : ""}`).join(", ")}
                </div>
              ) : null}
              {approval.lines.length && approval.lines.every((l) => approvalDone[approvalKey(l)]) ? (
                <div style={{ marginTop: 8, fontWeight: 600, color: "#2f6b3a" }}>All {approval.lines.length} orders are in. It's cleared from your portal inbox.</div>
              ) : null}
            </>
          ) : null}
          {approvalBusy ? <div style={{ fontSize: "0.9rem", marginTop: 8 }}>{approvalBusy}</div> : null}
          {approvalErr ? <div style={{ fontSize: "0.9rem", marginTop: 8, color: "#a13a2a" }}>{approvalErr}</div> : null}
        </div>
      ) : null}

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        style={{
          display: "grid",
          gridTemplateColumns: "2fr 1fr",
          gap: "0.5rem",
          padding: "0.5rem",
          fontFamily: "sans-serif",
          fontSize: "0.85rem",
        }}
      >

        {/* ─── Reorder Modal ──────────────────────────── */}
        {isReorderModalOpen && (
          <div
            className="ms-dialog-overlay"
            style={{
            position: "fixed", top: 0, left: 0,
            width: "100%", height: "100%",
            background: "rgba(0,0,0,0.5)",
            display: "flex", alignItems: "flex-start", justifyContent: "center",
            zIndex: 1000
          }}>
            <div style={{
              background: "#fff",
              padding: "1rem",
              borderRadius: "0.5rem",
              width: "320px",
              boxShadow: "0 2px 10px rgba(0,0,0,0.2)"
            }}>
              <h3 style={{ margin: 0, marginBottom: "0.5rem" }}>Reorder Previous Job</h3>

              <label>Previous Order #</label>
              <input
                type="text"
                value={reorderData.previousOrder}
                onChange={(e) =>
                  setReorderData((d) => ({ ...d, previousOrder: e.target.value }))
                }
              />

              <label>New Due Date</label>
              <input
                type="date"
                value={reorderData.newDueDate}
                onChange={(e) =>
                  setReorderData((d) => ({ ...d, newDueDate: e.target.value }))
                }
              />

              {/* Quick-select buttons */}
              <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
                {[6, 7, 8, 10].map((weeks) => (
                  <button
                    type="button"
                    key={weeks}
                    onClick={() =>
                      setReorderData((d) => ({
                        ...d,
                        newDueDate: new Date(
                          Date.now() + weeks * 7 * 24 * 60 * 60 * 1000
                        )
                          .toISOString()
                          .split("T")[0],
                      }))
                    }
                  >
                    {weeks} weeks
                  </button>
                ))}
              </div>

              <label>Due Type</label>
              <select
                value={reorderData.newDateType}
                onChange={(e) =>
                  setReorderData((d) => ({ ...d, newDateType: e.target.value }))
                }
              >
                <option>Hard Date</option>
                <option>Soft Date</option>
              </select>

              <label>Notes</label>
              <textarea
                value={reorderData.notes}
                onChange={(e) =>
                  setReorderData((d) => ({ ...d, notes: e.target.value }))
                }
              />

              {/* ✅ Always-visible Preview Section */}
              <div style={{ marginBottom: "1rem" }}>
                <label>Preview:</label><br />
                <div
                  style={{
                    width: "100%",
                    height: "160px",
                    border: "1px solid #ccc",
                    borderRadius: "4px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    marginTop: "0.5rem",
                    background: "#f9f9f9"
                  }}
                >
                  {reorderData.previewUrl ? (
                    <img
                      src={reorderData.previewUrl}
                      alt="Preview"
                      style={{
                        maxHeight: "100%",
                        maxWidth: "100%",
                        objectFit: "contain",
                        borderRadius: "4px"
                      }}
                    />
                  ) : (
                    <span style={{ color: "#888", fontStyle: "italic" }}>No preview yet</span>
                  )}
                </div>
              </div>

              <div style={{ textAlign: "right" }}>
                <button
                  type="button"
                  onClick={() => setIsReorderModalOpen(false)}
                  style={{ marginRight: "0.5rem", padding: "0.25rem 0.5rem" }}
                >
                  Cancel
                </button>
                <button
                  className="btn"
                  onClick={(e) => handleReorderSubmit(e)}
                  disabled={
                    !reorderData.previousOrder ||
                    !reorderData.newDueDate ||
                    !reorderData.newDateType
                  }
                >
                  Submit
                </button>
              </div>
            </div>
          </div>
        )}


        <div style={{ gridColumn: "2 / 3", textAlign: "right", marginBottom: "0.5rem", display: "flex", justifyContent: "flex-end", gap: "0.5rem", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => navigate("/order-confirmation")}
            style={{
              padding: "0.25rem 0.5rem",
              fontSize: "0.8rem",
              background: "#16a34a",
              color: "#fff",
              border: "none",
              borderRadius: "3px",
              cursor: "pointer",
            }}
          >
            Create Order Confirmation
          </button>
          <button
            type="button"
            onClick={openEditOrderPicker}
            disabled={loadingEditJob || reorderingLastJob}
            style={{
              padding: "0.25rem 0.5rem",
              fontSize: "0.8rem",
              background: loadingEditJob ? "#fcd34d" : "#d97706",
              color: "#fff",
              border: "none",
              borderRadius: "3px",
              cursor: loadingEditJob ? "wait" : "pointer",
            }}
            title="Search by company, then open any non-complete order to edit"
          >
            {loadingEditJob ? "Loading…" : "Edit Order"}
          </button>
          <button
            type="button"
            onClick={() => navigate("/reorder")}
            style={{
              padding: "0.25rem 0.5rem",
              fontSize: "0.8rem",
              background: "#007bff",
              color: "#fff",
              border: "none",
              borderRadius: "3px",
              cursor: "pointer",
            }}
          >
            Reorder Previous Job
          </button>
        </div>
        {/* LEFT COLUMN */}
        <div style={{ display: "grid", gap: "0.5rem" }}>
          {/* Order Details */}
          <fieldset style={{ padding: "0.5rem" }}>
            <legend>Order Details</legend>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: "0.5rem",
              }}
            >            
            {/* COMPANY INLINE TYPE-AHEAD */}
            <div style={{ marginBottom: "0.5rem", position: "relative" }}>
              <label style={{ display: "block" }}>
                Company Name*
                {companyInvalid && <span style={{ color: "red", marginLeft: "4px" }}>🚩</span>}
                <br />
                <input
                  ref={companyInputRef}
                  name="company"
                  placeholder="Company Name*"
                  required
                  autoComplete="off"
                  style={{ width: "80%", fontSize: "0.85rem", padding: "0.25rem" }}
                  onChange={handleCompanyInput}
                  value={form.company}
                  list="os-company-list"
                />
                </label>
            </div>

            <div>
              <label>
                Design Name*<br />
                <input
                  name="designName"
                  value={form.designName}
                  onChange={handleChange}
                  required
                  style={{ width: "80%" }}
                />
              </label>
            </div>
            <div>
              <label>
                Quantity*{isNeedlepoint ? " (from size chart)" : ""}<br />
                <input
                  name="quantity"
                  type="number"
                  value={form.quantity}
                  onChange={handleChange}
                  required={!isNeedlepoint}
                  readOnly={isNeedlepoint}
                  style={{
                    width: "80%",
                    background: isNeedlepoint ? "#f3f4f6" : undefined,
                  }}
                />
              </label>
            </div>
            {/* PRODUCT INLINE TYPE-AHEAD */}
            <div style={{ marginBottom: "0.5rem", position: "relative" }}>
              <label style={{ display: "block" }}>
                Product*
                {productInvalid && <span style={{ color: "red", marginLeft: "4px" }}>🚩</span>}
                <br />
                <input
                  ref={productInputRef}
                  name="product"
                  placeholder="Product*"
                  required
                  autoComplete="off"
                  style={{ width: "80%", fontSize: "0.85rem", padding: "0.25rem" }}
                  onChange={handleProductInput}
                  value={form.product}
                  list="os-product-list"
                />
                </label>
                {/* datalist moved to global section at bottom */}
            </div>
            <div>
              <label>
                Price*<br />
                <input
                  name="price"
                  type="number"
                  value={form.price}
                  onChange={handleChange}
                  required
                  style={{ width: "80%" }}
                />
              </label>
            </div>
            <div>
              <label>
                Due Date*<br/>
                <input
                  name="dueDate"
                  type="date"
                  value={form.dueDate}
                  onChange={handleChange}
                  required
                  style={{ width: "80%" }}
                />
                <div style={{ marginTop: "0.25rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button type="button" onClick={() => setDueDateWeeks(6)}>
                    6 Weeks
                  </button>
                  <button type="button" onClick={() => setDueDateWeeks(7)}>
                    7 Weeks
                  </button>
                  <button type="button" onClick={() => setDueDateWeeks(8)}>
                    8 Weeks
                  </button>
                  <button type="button" onClick={() => setDueDateWeeks(10)}>
                    10 Weeks
                  </button>
                </div>
              </label>
            </div>

            <div>
              <label>
                Hard/Soft Date*<br />
                <select
                  name="dateType"
                  value={form.dateType}
                  onChange={handleChange}
                  style={{ width: "80%" }}
                >
                  <option>Hard Date</option>
                  <option>Soft Date</option>
                </select>
              </label>
            </div>
            <div>
              <label>
                Shipping*<br />
                <select
                  name="shippingType"
                  value={form.shippingType}
                  onChange={handleChange}
                  required
                  style={{ width: "80%" }}
                >
                  <option value="UPS">UPS</option>
                  <option value="Local Delivery">Local delivery</option>
                </select>
              </label>
              <div style={{ marginTop: "0.25rem", color: "#6b7280", maxWidth: "80%" }}>
                Local delivery ships the workday before the due date.
              </div>
            </div>
            <div>
              <label>
                REP<br />
                <select
                  name="salesRep"
                  value={form.salesRep}
                  onChange={handleChange}
                  style={{ width: "80%" }}
                >
                  <option value="">—</option>
                  {salesReps.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {form.salesRep && form.salesRep === autoRep.current ? (
                <div style={{ marginTop: "0.25rem", color: "#6b7280", maxWidth: "80%" }}>
                  {form.company}'s rep. Change it here for just this order.
                </div>
              ) : null}
            </div>
            <div>
              <label>
                PO #<span style={{ color: "#6b7280", fontWeight: 400 }}> (optional)</span>
                <br />
                <input
                  name="poNumber"
                  value={form.poNumber}
                  onChange={handleChange}
                  placeholder="Customer PO"
                  autoComplete="off"
                  style={{ width: "80%" }}
                />
              </label>
            </div>
          </div>
        </fieldset>

        {/* Needlepoint belt sizes / towels — no materials */}
        {isNeedlepoint ? (
          <fieldset style={{ padding: "1rem", marginBottom: "2rem" }}>
            <legend style={{ marginBottom: "1rem", fontSize: "1.1rem", fontWeight: 600 }}>
              Belt sizes
            </legend>
            <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 10 }}>
              Needlepoint does not use materials. Enter quantities for each waist size.
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(48px, 1fr))",
                gap: 6,
              }}
            >
              {NEEDLEPOINT_BELT_SIZES.map((size) => (
                <label
                  key={size}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 4,
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  {size}
                  <input
                    type="number"
                    min="0"
                    inputMode="numeric"
                    value={needlepointSizes[size] || ""}
                    onChange={(e) =>
                      setNeedlepointSizes((prev) => ({ ...prev, [size]: e.target.value }))
                    }
                    style={{
                      width: "100%",
                      minWidth: 40,
                      padding: "6px 4px",
                      textAlign: "center",
                      border: "1px solid #ccc",
                      borderRadius: 4,
                    }}
                    aria-label={`Quantity for size ${size}`}
                  />
                </label>
              ))}
            </div>
            <div style={{ marginTop: 10, fontSize: 13, fontWeight: 700 }}>
              Total qty: {needlepointTotalQty(needlepointSizes) || 0}
            </div>
          </fieldset>
        ) : isTowel ? (
          <fieldset style={{ padding: "1rem", marginBottom: "2rem" }}>
            <legend style={{ marginBottom: "1rem", fontSize: "1.1rem", fontWeight: 600 }}>
              Materials
            </legend>
            <div style={{ fontSize: 13, color: "#6b7280" }}>
              Towels do not use materials — nothing to enter here.
            </div>
          </fieldset>
        ) : (
        <fieldset style={{ padding: "1rem", marginBottom: "2rem" }}>
          <legend style={{ marginBottom: "1rem", fontSize: "1.1rem", fontWeight: 600 }}>
            Materials
            {materialsInvalid && <span style={{ color: "red", marginLeft: "0.5rem" }}>🚩</span>}
          </legend>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              marginBottom: 12,
            }}
          >
            <button
              type="button"
              onClick={suggestMaterialsFromArtwork}
              disabled={suggestingMaterials}
              title="Optional: sample production artwork colors and match Material Inventory"
              style={{
                padding: "6px 12px",
                fontSize: 13,
                fontWeight: 600,
                borderRadius: 8,
                border: "1px solid #c7d2fe",
                background: suggestingMaterials ? "#eef2ff" : "#fff",
                color: "#312e81",
                cursor: suggestingMaterials ? "wait" : "pointer",
              }}
            >
              {suggestingMaterials ? "Suggesting…" : "Suggest from artwork"}
            </button>
            <span style={{ fontSize: 12, color: "#6b7280" }}>
              Optional — uses the same Production Files image you attach for submit (PNG/JPG). No extra upload.
            </span>
          </div>
          {materialSuggestNote ? (
            <div
              style={{
                fontSize: 12,
                color: "#1e3a8a",
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                borderRadius: 8,
                padding: "8px 10px",
                marginBottom: 12,
              }}
            >
              {materialSuggestNote}
            </div>
          ) : null}
          {materialSuggestErr ? (
            <div
              style={{
                fontSize: 12,
                color: "#92400e",
                background: "#fffbeb",
                border: "1px solid #fde68a",
                borderRadius: 8,
                padding: "8px 10px",
                marginBottom: 12,
              }}
              role="alert"
            >
              {materialSuggestErr}
            </div>
          ) : null}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "1rem",
            }}
          >
            {/* Left: Material 1–3 */}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              {[0, 1, 2].map((i) => (
                <div key={i} style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    ref={(el) => (materialInputRefs.current[i] = el)}
                    type="text"
                    placeholder={`Material ${i + 1}${i === 0 ? "*" : ""}`}
                    value={form.materials[i]}
                    onChange={handleMaterialInput(i)}
                    onBlur={() => promptNewMaterialIfUnknown("materials", i, form.materials[i])}
                    list="os-material-list"
                    autoComplete="off"
                    required={i === 0}
                    style={{ flex: 1, padding: "0.5rem", border: "1px solid #ccc", borderRadius: "4px" }}
                  />
                  <input
                    type="number"
                    placeholder="%"
                    value={form.materialPercents[i] || ""}
                    onChange={(e) => handleMaterialPercentChange(i, e.target.value)}
                    min="0"
                    max="100"
                    style={{
                      width: "3rem",
                      padding: "0.5rem",
                      border: "1px solid #ccc",
                      borderRadius: "4px",
                      textAlign: "right",
                    }}
                  />
                </div>
              ))}
            </div>

            {/* Middle: Material 4–5 + Back Material */}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              {[3, 4].map((i) => (
                <div key={i} style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    ref={(el) => (materialInputRefs.current[i] = el)}
                    type="text"
                    placeholder={`Material ${i + 1}`}
                    value={form.materials[i]}
                    onChange={handleMaterialInput(i)}
                    onBlur={() => promptNewMaterialIfUnknown("materials", i, form.materials[i])}
                    list="os-material-list"
                    autoComplete="off"
                    style={{ flex: 1, padding: "0.5rem", border: "1px solid #ccc", borderRadius: "4px" }}
                  />
                  <input
                    type="number"
                    placeholder="%"
                    value={form.materialPercents[i] || ""}
                    onChange={(e) => handleMaterialPercentChange(i, e.target.value)}
                    min="0"
                    max="100"
                    style={{
                      width: "3rem",
                      padding: "0.5rem",
                      border: "1px solid #ccc",
                      borderRadius: "4px",
                      textAlign: "right",
                    }}
                  />
                </div>
              ))}

              {/* Back Material (placeholder-only label, required iff Product contains "full") */}
              <div style={{ display: "flex", flexDirection: "column" }}>
                <input
                  ref={backMaterialRef}
                  id="backMaterial"
                  type="text"
                  placeholder={`Back Material${form.product.toLowerCase().includes("full") ? "*" : ""}`}
                  value={form.backMaterial}
                  onChange={handleBackMaterialInput}
                  onBlur={() => promptNewMaterialIfUnknown("backMaterial", null, form.backMaterial)}
                  list="os-material-list"
                  autoComplete="off"
                  required={form.product.toLowerCase().includes("full")}
                  style={{ padding:"0.5rem", border:"1px solid #ccc", borderRadius:"4px" }}
                />
              </div>
            </div>

            {/* Right: EMB Backing & Fur Color */}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <select
                  id="embBacking"
                  name="embBacking"
                  value={form.embBacking}
                  onChange={handleChange}
                  required
                  style={{ padding: "0.5rem", border: "1px solid #ccc", borderRadius: "4px" }}
                >
                  <option value="">EMB Backing*</option>
                  <option value="Cut Away">Cut Away</option>
                  <option value="Tear Away">Tear Away</option>
                </select>
              </div>

              <div style={{ display: "flex", flexDirection: "column" }}>
                <input
                  ref={furColorRef}
                  id="furColor"
                  type="text"
                  placeholder={`Fur Color${furNotNeeded ? "" : "*"}`}
                  value={form.furColor}
                  onChange={handleFurColorInput}
                  onBlur={() => promptNewMaterialIfUnknown("furColor", null, form.furColor)}
                  list="os-material-list"
                  autoComplete="off"
                  required={!furNotNeeded}
                  style={{ padding:"0.5rem", border:"1px solid #ccc", borderRadius:"4px" }}
                />
              </div>
            </div>
          </div>

        </fieldset>
        )}
        {/* Additional Info + Files */}
        <fieldset style={{ padding: "0.5rem" }}>
          <legend>Additional Info</legend>
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <div>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={useOrderShipAddress}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setUseOrderShipAddress(checked);
                    if (checked) {
                      setShowOrderShipAddressModal(true);
                    } else {
                      setOrderShipAddressForm({
                        companyName: "",
                        contactName: "",
                        phone: "",
                        street1: "",
                        street2: "",
                        city: "",
                        state: "",
                        zip: "",
                      });
                    }
                  }}
                />
                Ship to a different address for this order
              </label>
              {useOrderShipAddress && (
                <button
                  type="button"
                  onClick={() => setShowOrderShipAddressModal(true)}
                  style={{ marginTop: "0.35rem", padding: "0.35rem 0.75rem" }}
                >
                  Edit order shipping address
                </button>
              )}
            </div>
            <div>
              <label>
                Notes<br />
                <textarea
                  name="notes"
                  value={form.notes}
                  onChange={handleChange}
                  rows={2}
                  style={{ width: "80%" }}
                />
              </label>
            </div>
            {form.isReorder && (
              <div>
                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "0.5rem",
                    cursor: isTrueReorderEligible(form, reorderJob)
                      ? "pointer"
                      : "not-allowed",
                    opacity: isTrueReorderEligible(form, reorderJob) ? 1 : 0.7,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={
                      trueReorder &&
                      isTrueReorderEligible(form, reorderJob)
                    }
                    disabled={!isTrueReorderEligible(form, reorderJob)}
                    onChange={(e) => setTrueReorder(e.target.checked)}
                  />
                  <span>
                    <strong>True 100% reorder</strong> — same design, product, and materials.
                    Copies the usual reorder files, then stamps a new production sheet in the
                    background on the shop PC (same stop marks, no Wilcom takeover).
                  </span>
                </label>
                {!isTrueReorderEligible(form, reorderJob) && (
                  <div style={{ fontSize: "0.85rem", color: "#666", marginTop: "0.25rem" }}>
                    Design, product, or materials changed, so this will stay a normal reorder
                    (no stamp).
                  </div>
                )}
              </div>
            )}
            <div
              style={{
                textAlign: "center",
                display: "flex",
                gap: "1rem",
                justifyContent: "center",
              }}
            >
              <button
                type="submit"
                style={{
                  marginTop: "0.5rem",
                  padding: "0.5rem 1rem",
                  background: editingOrderNumber ? "#d97706" : undefined,
                  color: editingOrderNumber ? "#fff" : undefined,
                  border: editingOrderNumber ? "none" : undefined,
                  borderRadius: editingOrderNumber ? 4 : undefined,
                  fontWeight: editingOrderNumber ? 700 : undefined,
                }}
              >
                {isSubmitting
                  ? editingOrderNumber
                    ? "Saving…"
                    : "Submitting…"
                  : editingOrderNumber
                    ? "Save Changes"
                    : "Submit"}
              </button>
            </div>
          </div>
        </fieldset>
      </div>

      {/* RIGHT COLUMN: Uploads + Previews */}
      <div style={{ display: "grid", gap: "0.5rem" }}>
        {/* ── Production Upload + Preview ─────────────────────────────── */}
        <div>
          <h3 style={{ margin: "0.25rem 0" }}>Production Files</h3>
          <input
            type="file"
            multiple
            {...(isNeedlepoint
              ? { accept: "image/*,.pdf,.json,.jrneedlepoint.json,application/json" }
              : { accept: "image/*,.pdf,.ai,.eps,application/pdf,application/postscript,application/illustrator" })}
            // the browser only knows about files picked in this box; artwork built by the form (Studio flats,
            // Start orders) is already attached, so the box is only required while nothing is
            required={!form.isReorder && !editingOrderNumber && prodFiles.length === 0}
            onChange={(e) => handleFileChange(e, setProdFiles, setProdPreviews, prodPreviewUrlsRef)}
            style={{ marginBottom: "0.5rem" }}
          />
          {editingOrderNumber && (
            <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem", color: "#92400e" }}>
              Existing production photos stay unless you upload replacements above.
              {editExistingProdThumbs.length > 0 && prodPreviews.length === 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                  {editExistingProdThumbs.map((t) => (
                    <img
                      key={t.id}
                      src={t.url}
                      alt={t.name}
                      style={{
                        width: 56,
                        height: 56,
                        objectFit: "contain",
                        border: "1px solid #fcd34d",
                        borderRadius: 4,
                        background: "#fffbeb",
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          {isNeedlepoint && (
            <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem", color: "#6b7280" }}>
              Needlepoint Studio: attach the saved <code>.jrneedlepoint.json</code> to see a belt thumbnail.
            </div>
          )}
          {!isNeedlepoint && (
            <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem", color: "#6b7280" }}>
              JR presentation PDF: after Open, pick a page tile — that page’s flat PNG becomes the production preview (one order per page).
            </div>
          )}
          {!isNeedlepoint && !orderArt.arts.length && (
            <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem", color: "#6b7280" }}>
              Illustrator (.ai) or EPS: checked against our headcover pattern, and refitted when it doesn’t match.
            </div>
          )}
          <OrderArtCards art={orderArt} />
          {jrPresentationBusy && (
            <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem", color: "#4338ca" }}>
              Reading JR presentation pages…
            </div>
          )}
          {jrFlatPreviewBusy && (
            <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem", color: "#4338ca" }}>
              Loading flat PNG preview…
            </div>
          )}
          {jrPresentationInfo && Array.isArray(jrPresentationInfo.designs) && (
            <div
              style={{
                fontSize: "0.9rem",
                marginBottom: "0.75rem",
                padding: "0.65rem 0.85rem",
                borderRadius: 8,
                border: `2px solid ${
                  jrSelectedDesignId
                    ? "#86efac"
                    : jrPresentationInfo.designs.some((d) => d.idKind === "drive")
                      ? "#fbbf24"
                      : "#fecaca"
                }`,
                background: jrSelectedDesignId
                  ? "#f0fdf4"
                  : jrPresentationInfo.designs.some((d) => d.idKind === "drive")
                    ? "#fffbeb"
                    : "#fef2f2",
                color: "#111827",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 10,
              }}
            >
              <div style={{ flex: "1 1 180px" }}>
                <div style={{ fontWeight: 700 }}>
                  {jrSelectedDesignId
                    ? (() => {
                        const d = jrPresentationInfo.designs.find(
                          (x) => String(x.designId || "") === String(jrSelectedDesignId)
                        );
                        return d
                          ? `Selected: page ${d.page}${
                              d.productType
                                ? ` · ${String(d.productType).replace(/_/g, " ")}`
                                : ""
                            }`
                          : "Design selected";
                      })()
                    : "Choose a page tile for this order"}
                </div>
                <div style={{ fontSize: "0.82rem", color: "#4b5563", marginTop: 2 }}>
                  {jrPresentationInfo.filename ? `${jrPresentationInfo.filename} · ` : ""}
                  {jrPresentationInfo.designs.length} page
                  {jrPresentationInfo.designs.length === 1 ? "" : "s"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setJrTilePickerOpen(true)}
                style={{
                  padding: "8px 14px",
                  borderRadius: 8,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#fff",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {jrSelectedDesignId ? "Change page" : "Pick page"}
              </button>
              {jrPresentationInfo.designs.every((d) => d.idKind === "studio") && (
                <div style={{ flexBasis: "100%", color: "#555", fontSize: "0.85rem" }}>
                  Headcover Studio PDF — picking a page builds that design’s 300 dpi flat (takes a few seconds).
                </div>
              )}
              {!jrPresentationInfo.designs.some((d) => d.idKind === "drive" || d.idKind === "studio") && (
                <div style={{ flexBasis: "100%", color: "#92400e", fontSize: "0.85rem" }}>
                  This PDF has no Drive flats — pick a page and we’ll use a rasterized
                  PNG from that page (or attach a flat PNG manually).
                </div>
              )}
            </div>
          )}
          <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem" }}>
            {jrSelectedDesignId &&
            Array.isArray(jrPresentationInfo?.designs) &&
            jrPresentationInfo.designs.some(
              (d) => String(d.designId || "") === String(jrSelectedDesignId)
            )
              ? (() => {
                  const d = jrPresentationInfo.designs.find(
                    (x) => String(x.designId || "") === String(jrSelectedDesignId)
                  );
                  return (
                    d?.suggestedFilename ||
                    `${String(d?.productType || "design").replace(/_/g, "-")}-flat.png`
                  );
                })()
              : prodFiles.map((f) => f.name).join(", ")}
          </div>

          <fieldset style={{ padding: "0.5rem", height: "50%" }}>
            <legend>Production Preview</legend>
            <div style={{ overflow: "auto", height: "100%" }}>
              {prodPreviews.map((p, i) => (
                <div key={i} style={{ position: "relative", marginBottom: "0.5rem" }}>
                  <button
                    type="button"
                    onClick={() => (p.artId ? orderArt.remove(p.artId) : removeProdFile(i))}
                    style={{
                      position: "absolute",
                      top: 0,
                      right: 0,
                      border: "none",
                      background: "transparent",
                      cursor: "pointer",
                      fontSize: "1rem",
                      lineHeight: 1,
                      zIndex: 1,
                    }}
                    aria-label="Remove file"
                  >
                    ×
                  </button>
                  {String(p.type || "").startsWith("image/") ? (
                    <div>
                      <img
                        src={p.url}
                        alt={p.name}
                        style={{
                          maxWidth: "100%",
                          maxHeight: p.studioPackage || p.jrPresentationFlat ? 140 : 80,
                          objectFit: "contain",
                          display: "block",
                          background:
                            p.studioPackage || p.jrPresentationFlat
                              ? "#f3f4f6"
                              : "transparent",
                          borderRadius: 4,
                        }}
                      />
                      {p.studioPackage && (
                        <div style={{ fontSize: "0.75rem", color: "#4b5563", marginTop: 4 }}>
                          Belt preview
                          {p.designName ? ` — ${p.designName}` : ""}
                          {p.leather || p.buckle
                            ? ` (${[p.leather, p.buckle].filter(Boolean).join(" / ")})`
                            : ""}
                        </div>
                      )}
                      {p.jrPresentationFlat && (
                        <div style={{ fontSize: "0.75rem", color: "#166534", marginTop: 4 }}>
                          Production flat
                          {p.page ? ` · page ${p.page}` : ""}
                          {p.productType
                            ? ` · ${String(p.productType).replace(/_/g, " ")}`
                            : ""}
                        </div>
                      )}
                    </div>
                  ) : p.type === "application/pdf" ? (
                    <iframe
                      src={p.url}
                      title={p.name}
                      style={{ width: "100%", height: 80 }}
                    />
                  ) : (
                    <div style={{ fontSize: "0.8rem" }}>📄 {p.name}</div>
                  )}
                  {!isNeedlepoint && !p.artId && !p.jrPresentationFlat && !p.studioPackage &&
                    prodFiles[i] && prodFiles[i].name === p.name && canFit(prodFiles[i], form.product) && (
                    <button
                      type="button"
                      onClick={() => orderArt.add(prodFiles[i], { replace: p, use: "fit" })}
                      style={{ marginTop: 4, padding: "4px 10px", fontSize: 12, fontWeight: 600, borderRadius: 6, border: "1px solid #9ca3af", background: "#fff", color: "#111827", cursor: "pointer" }}
                    >
                      Put it on my pattern
                    </button>
                  )}
                </div>
              ))}
              {prodFiles.some(
                (f) =>
                  f &&
                  (String(f.type || "").startsWith("image/") ||
                    /\.(png|jpe?g|webp|gif|bmp)$/i.test(String(f.name || "")))
              ) && !skipsMaterials && (
                <button
                  type="button"
                  onClick={suggestMaterialsFromArtwork}
                  disabled={suggestingMaterials}
                  style={{
                    marginTop: 6,
                    padding: "4px 10px",
                    fontSize: 12,
                    fontWeight: 600,
                    borderRadius: 6,
                    border: "1px solid #c7d2fe",
                    background: "#fff",
                    color: "#312e81",
                    cursor: suggestingMaterials ? "wait" : "pointer",
                  }}
                >
                  {suggestingMaterials
                    ? "Suggesting materials…"
                    : "Suggest materials from this production file"}
                </button>
              )}
            </div>
          </fieldset>
        </div>

        {/* ── Print Upload + Preview ──────────────────────────────────── */}
        <div>
          <h3 style={{ margin: "0.25rem 0", display: "flex", alignItems: "center", gap: "0.5rem" }}>
            Print Files
            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontWeight: "normal", fontSize: "0.9rem" }}>
              <input
                type="checkbox"
                checked={orderHasPrint || printPreviews.length > 0}
                disabled={printPreviews.length > 0}
                onChange={(e) => {
                  if (printPreviews.length > 0) {
                    setOrderHasPrint(true);
                    return;
                  }
                  setOrderHasPrint(e.target.checked);
                }}
                aria-label="Print column YES"
                title={
                  printPreviews.length > 0
                    ? "Remove the print preview to clear Print"
                    : "Check to mark Print YES without a file"
                }
              />
              Print: YES
            </label>
          </h3>
          <input
            type="file"
            multiple
            onChange={(e) => handleFileChange(e, setPrintFiles, setPrintPreviews, printPreviewUrlsRef)}
            style={{ marginBottom: "0.5rem" }}
          />
          {editingOrderNumber && (
            <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem", color: "#92400e" }}>
              Existing print photos stay unless you upload replacements.
              {editExistingPrintThumbs.length > 0 && printPreviews.length === 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                  {editExistingPrintThumbs.map((t) => (
                    <img
                      key={t.id}
                      src={t.url}
                      alt={t.name}
                      style={{
                        width: 56,
                        height: 56,
                        objectFit: "contain",
                        border: "1px solid #fcd34d",
                        borderRadius: 4,
                        background: "#fffbeb",
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          <div style={{ fontSize: "0.85rem", marginBottom: "0.5rem" }}>
            {printFiles.map((f) => f.name).join(", ")}
          </div>

          <fieldset style={{ padding: "0.5rem", height: "50%" }}>
            <legend>Print Preview</legend>
            <div style={{ overflow: "auto", height: "100%" }}>
              {printPreviews.map((p, i) => (
                <div key={i} style={{ position: "relative", marginBottom: "0.25rem" }}>
                  <button
                    type="button"
                    onClick={() => removePrintFile(i)}
                    style={{
                      position: "absolute",
                      top: 0,
                      right: 0,
                      border: "none",
                      background: "transparent",
                      cursor: "pointer",
                      fontSize: "1rem",
                      lineHeight: 1,
                    }}
                    aria-label="Remove file"
                  >
                    ×
                  </button>
                  {p.type.startsWith("image/") ? (
                    <img
                      src={p.url}
                      alt={p.name}
                      style={{ maxWidth: "100%", maxHeight: 80 }}
                    />
                  ) : p.type === "application/pdf" ? (
                    <iframe
                      src={p.url}
                      title={p.name}
                      style={{ width: "100%", height: 80 }}
                    />
                  ) : (
                    <div style={{ fontSize: "0.8rem" }}>📄 {p.name}</div>
                  )}
                </div>
              ))}
            </div>
          </fieldset>
        </div>
      </div>
      {/* ───────────────── Global datalists (stable mount) ───────────────── */}
      <datalist id="os-company-list">
        {companyNames.map((c) => <option key={c} value={c} />)}
      </datalist>

      <datalist id="os-product-list">
        {productNames.map((p) => <option key={p} value={p} />)}
      </datalist>

      <datalist id="os-material-list">
        {materialNames.map((m) => <option key={m} value={m} />)}
      </datalist>
      {/* ─────────────────────────────────────────────────────────────────── */}

      {jrTilePickerOpen &&
        jrPresentationInfo &&
        Array.isArray(jrPresentationInfo.designs) && (
          <div
            className="ms-dialog-overlay"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,0.55)",
              zIndex: 10006,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "12px",
              boxSizing: "border-box",
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="jr-tile-picker-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && jrSelectedDesignId) {
                setJrTilePickerOpen(false);
              }
            }}
          >
            <div
              style={{
                background: "#fafafa",
                borderRadius: 14,
                width: "min(920px, 100%)",
                maxHeight: "min(92vh, 820px)",
                padding: "16px 18px 14px",
                boxShadow: "0 16px 48px rgba(0,0,0,0.28)",
                border: "1px solid #e5e7eb",
                overflow: "auto",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 12,
                  marginBottom: 12,
                }}
              >
                <div>
                  <h3
                    id="jr-tile-picker-title"
                    style={{
                      margin: 0,
                      fontSize: 18,
                      fontWeight: 700,
                      color: "#1e3a8a",
                    }}
                  >
                    Pick a design for this order
                  </h3>
                  <p style={{ margin: "6px 0 0", fontSize: 13, color: "#4b5563" }}>
                    {jrPresentationInfo.filename
                      ? `${jrPresentationInfo.filename} — `
                      : ""}
                    each tile is one PDF page. Selecting a tile loads that page’s
                    production flat. If that page has a print PDF, it is added to
                    Print Preview — remove it there to skip the print file.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setJrTilePickerOpen(false)}
                  aria-label="Close"
                  style={{
                    border: "none",
                    background: "transparent",
                    fontSize: 22,
                    lineHeight: 1,
                    cursor: "pointer",
                    color: "#6b7280",
                    padding: 4,
                  }}
                >
                  ×
                </button>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
                  gap: 12,
                }}
              >
                {jrPresentationInfo.designs.map((d, i) => {
                  const id = String(d.designId || "");
                  const missingDriveFlat = d.idKind !== "drive";
                  const printKind = String(d.printIdKind || "");
                  const selected = jrSelectedDesignId === id;
                  const thumb =
                    d.pageThumbDataUrl ||
                    (Array.isArray(jrPresentationInfo.pageTiles)
                      ? jrPresentationInfo.pageTiles.find(
                          (t) => Number(t.page) === Number(d.page)
                        )?.thumbDataUrl
                      : "") ||
                    "";
                  return (
                    <button
                      key={id || i}
                      type="button"
                      disabled={jrFlatPreviewBusy}
                      onClick={async () => {
                        await applyJrPresentationDesign(d);
                        setJrTilePickerOpen(false);
                      }}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "stretch",
                        gap: 8,
                        padding: 10,
                        borderRadius: 10,
                        border: `2px solid ${
                          selected
                            ? "#16a34a"
                            : missingDriveFlat
                              ? "#fbbf24"
                              : "#d1d5db"
                        }`,
                        background: selected ? "#ecfdf5" : "#fff",
                        cursor: jrFlatPreviewBusy ? "wait" : "pointer",
                        opacity: jrFlatPreviewBusy ? 0.7 : 1,
                        textAlign: "left",
                      }}
                    >
                      <div
                        style={{
                          aspectRatio: "1 / 1",
                          borderRadius: 8,
                          background: "#f3f4f6",
                          border: "1px solid #e5e7eb",
                          overflow: "hidden",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={`Page ${d.page}`}
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "contain",
                            }}
                          />
                        ) : (
                          <span style={{ fontSize: 13, color: "#9ca3af" }}>
                            Page {d.page}
                          </span>
                        )}
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: "#111827" }}>
                          Page {d.page}
                          {d.productType
                            ? ` · ${String(d.productType).replace(/_/g, " ")}`
                            : ""}
                        </div>
                        {presentationSwatches(d).length || d.furColorName ? (
                          <div style={{ fontSize: 12, color: "#1e3a8a", marginTop: 2 }}>
                            {presentationSwatches(d)
                              .map(swatchMaterialLabel)
                              .filter(Boolean)
                              .join(", ") || "No material swatch"}
                            {d.furColorName ? ` · ${d.furColorName}` : ""}
                          </div>
                        ) : (
                          <div style={{ fontSize: 12, color: "#9ca3af", marginTop: 2 }}>
                            No swatch names on this page
                          </div>
                        )}
                        {missingDriveFlat ? (
                          <div style={{ fontSize: 12, color: "#92400e", marginTop: 2 }}>
                            No Drive flat — click to use this PDF page
                          </div>
                        ) : (
                          <div style={{ fontSize: 12, color: "#6b7280", marginTop: 2 }}>
                            Use this flat PNG
                          </div>
                        )}
                        {printKind === "drive" ? (
                          <div style={{ fontSize: 12, color: "#166534", marginTop: 2 }}>
                            Includes a print file
                          </div>
                        ) : printKind === "local" ? (
                          <div style={{ fontSize: 12, color: "#b45309", marginTop: 2 }}>
                            Print file was not uploaded
                          </div>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
              {!jrSelectedDesignId && (
                <div
                  style={{
                    marginTop: 12,
                    fontSize: 13,
                    fontWeight: 600,
                    color: "#92400e",
                  }}
                >
                  Select a tile to continue — required before submit.
                </div>
              )}
            </div>
          </div>
        )}

      {showOrderShipAddressModal && (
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
          aria-labelledby="order-ship-address-title"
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
            <h3 id="order-ship-address-title" style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 700, color: "#1a237e" }}>
              Order shipping address
            </h3>
            <p style={{ margin: "0 0 10px", fontSize: 12, color: "#546e7a" }}>
              Saved on this order only. When you ship this order later, this address will be used instead of the company default.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <input name="companyName" value={orderShipAddressForm.companyName} onChange={handleOrderShipAddressInputChange} placeholder="Company Name (optional)" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="contactName" value={orderShipAddressForm.contactName} onChange={handleOrderShipAddressInputChange} placeholder="Contact Name (optional)" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="phone" value={orderShipAddressForm.phone} onChange={handleOrderShipAddressInputChange} placeholder="Phone (optional)" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <div />
              <input name="street1" value={orderShipAddressForm.street1} onChange={handleOrderShipAddressInputChange} placeholder="Street Address 1 *" style={{ gridColumn: "1 / span 2", padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="street2" value={orderShipAddressForm.street2} onChange={handleOrderShipAddressInputChange} placeholder="Street Address 2" style={{ gridColumn: "1 / span 2", padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="city" value={orderShipAddressForm.city} onChange={handleOrderShipAddressInputChange} placeholder="City *" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
              <input name="state" value={orderShipAddressForm.state} onChange={handleOrderShipAddressInputChange} placeholder="State (2-letter) *" maxLength={2} style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5", textTransform: "uppercase" }} />
              <input name="zip" value={orderShipAddressForm.zip} onChange={handleOrderShipAddressInputChange} placeholder="ZIP (5-digit) *" style={{ padding: "8px", borderRadius: 8, border: "1px solid #b0bec5" }} />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button
                type="button"
                onClick={() => {
                  setShowOrderShipAddressModal(false);
                  if (!validateOrderShipAddress(orderShipAddressForm).ok) {
                    setUseOrderShipAddress(false);
                  }
                }}
                style={{ minWidth: 88, minHeight: 44, padding: "0 14px", borderRadius: 8, border: "1px solid #90a4ae", background: "#fff", cursor: "pointer", fontWeight: 600 }}
              >
                {validateOrderShipAddress(orderShipAddressForm).ok ? "Done" : "Cancel"}
              </button>
              <button
                type="button"
                onClick={() => {
                  const checked = validateOrderShipAddress(orderShipAddressForm);
                  if (!checked.ok) {
                    alert(checked.message);
                    return;
                  }
                  setOrderShipAddressForm(checked.value);
                  setShowOrderShipAddressModal(false);
                }}
                style={{ minWidth: 88, minHeight: 44, padding: "0 14px", borderRadius: 8, border: "1px solid #0d47a1", background: "#1565c0", color: "#fff", cursor: "pointer", fontWeight: 600 }}
              >
                Save address
              </button>
            </div>
          </div>
        </div>
      )}
    </form>  
  </>      
);               
}  