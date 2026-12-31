/* Enters a list of orders one after another while Justin does something else. It lives outside the order page, so
   moving to another tab of the app doesn't stop it; closing or reloading the browser tab does (open the approval
   again and it carries on with what's left).
   One at a time on purpose: the server gives each order the next free number. An order whose answer got lost is
   looked up before anything else happens and is never sent twice on its own. */
import axios from "axios";
import { API_ROOT } from "./apiRoot";

let state = null;   // { approvalId, company, status: running|stopping|done, items: [{key,label,status,order,error}] }
const subs = new Set();
const emit = () => { state = state && { ...state, items: state.items.slice() }; subs.forEach((f) => f(state)); };
export const batchState = () => state;
export const batchRunning = () => !!state && state.status !== "done";
export function subscribeBatch(f) { subs.add(f); f(state); return () => { subs.delete(f); }; }
export function stopBatch() { if (batchRunning()) { state.status = "stopping"; emit(); } }
export function dismissBatch() { if (!batchRunning()) { state = null; emit(); } }

const doneKey = (id) => `jr-approval-done-${id}`;   // the same list the approval buttons use
const pendingKey = (id) => `jr-approval-sending-${id}`;
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch (_) { return {}; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
export const readDone = (id) => readJson(doneKey(id));
export const readPending = (id) => readJson(pendingKey(id));
export function setDone(id, key, order) { const d = readDone(id); d[key] = String(order); writeJson(doneKey(id), d); }
export function setPending(id, key, val) { const p = readPending(id); if (val) p[key] = val; else delete p[key]; writeJson(pendingKey(id), p); }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP = 20000;   // start to start: keeps the Google Sheet under its per-minute limit
const errText = (e) => e?.response?.data?.error || e?.message || "Something went wrong";
const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
const orderNo = (j) => parseInt(String(j?.["Order #"] || j?.orderId || "").replace(/,/g, ""), 10) || 0;

async function companyJobs(company) {
  const { data } = await axios.get(`${API_ROOT}/jobs-for-company?company=${encodeURIComponent(company)}`, { withCredentials: true, timeout: 60000 });
  return (data && data.jobs) || [];
}
/** The order a lost answer belongs to: same design, product and quantity, newer than anything there before it was sent. */
export function matchSentOrder(jobs, sent, used) {
  const hits = jobs.filter((j) => orderNo(j) > sent.after && !used.has(String(orderNo(j)))
    && same(j.Design, sent.design) && same(j.Product, sent.product) && Number(j.Quantity) === Number(sent.qty));
  return hits.length ? String(Math.min(...hits.map(orderNo))) : "";
}
export async function findSentOrder(approvalId, company, sent) {
  return matchSentOrder(await companyJobs(company), sent, new Set(Object.values(readDone(approvalId))));
}

function formFor(o, file) {
  const fd = new FormData(), set = (k, v) => fd.append(k, v == null ? "" : String(v));
  ["company", "designName", "quantity", "product", "price", "dueDate", "dateType", "shippingType", "salesRep", "poNumber", "backMaterial", "embBacking", "furColor", "notes"].forEach((k) => set(k, o[k]));
  for (let i = 0; i < 5; i++) { const m = (o.materials || [])[i]; set("materials", m ? m.name : ""); set("materialPercents", m ? m.pct : ""); }
  if (o.needlepointSizes) set("needlepointSizes", JSON.stringify(o.needlepointSizes));
  set("trueReorder", "false"); set("print", o.print ? "YES" : "NO");
  fd.append("prodFiles", file);
  return fd;
}

async function afterSaved(studio, designNo, o, order) {   // what the order form does once an order is saved; none of it can undo the order
  const notes = [];
  const fd = new FormData(); fd.append("letter", o.design.designLetter); fd.append("order", order);
  await axios.post(`${API_ROOT}/headcover-studio/studio-session/${encodeURIComponent(designNo)}/ordered`, fd, { withCredentials: true }).catch((e) => console.warn("Not marked ordered:", e));
  if (o.design.studio?.spec?.kind === "patch") {
    try {
      const { patchLaserFiles } = await import("./headcoverStudio/rebuild");
      const files = await patchLaserFiles(studio, o.design, order), body = new FormData();
      files.forEach((f) => body.append("files", f, f.name));
      if (files.length) await axios.post(`${API_ROOT}/headcover-studio/order-laser-files/${encodeURIComponent(order)}`, body, { withCredentials: true });
    } catch (e) { notes.push(`laser files not saved (${errText(e)}). Edit the order and pick the design again.`); }
  }
  return notes.join(" ");
}

/**
 * @param {object} job { approvalId, designNo, company, studio, allKeys, orders: [{ key, label, design, ...order fields }] }
 */
export async function startBatch(job) {
  if (batchRunning()) throw new Error("Another set of orders is still going in.");
  state = { approvalId: job.approvalId, company: job.company, status: "running", items: job.orders.map((o) => ({ key: o.key, label: o.label, status: "queued", order: "", error: "" })) };
  emit();
  const leave = (e) => { e.preventDefault(); e.returnValue = ""; };
  window.addEventListener("beforeunload", leave);
  const go = () => run(job);
  try {
    if (navigator.locks) {
      await navigator.locks.request(`jr-batch-${job.approvalId}`, { ifAvailable: true }, async (lock) => {
        if (lock) return go();
        state.items.forEach((x) => { x.status = "error"; x.error = "Already going in from another browser tab."; });
        return undefined;
      });
    } else await go();
  } finally {
    window.removeEventListener("beforeunload", leave);
    state.status = "done";
    emit();
  }
}

async function run(job) {
  let after;
  const mark = (it, x) => { Object.assign(it, x); emit(); };
  try { after = Math.max(0, ...(await companyJobs(job.company)).map(orderNo)); } catch (e) {
    state.items.forEach((x) => { x.status = "error"; x.error = `Couldn't read the orders sheet: ${errText(e)}`; });
    return;
  }
  const submitUrl = process.env.REACT_APP_ORDER_SUBMIT_URL || `${API_ROOT.replace(/\/api$/, "")}/submit`;
  for (let i = 0; i < job.orders.length; i++) {
    const o = job.orders[i], it = state.items[i], began = Date.now();
    if (state.status === "stopping") { mark(it, { status: "error", error: "Stopped before this one." }); continue; }
    const already = readDone(job.approvalId)[o.key];
    if (already) { mark(it, { status: "done", order: already }); continue; }
    let sent = null;
    try {
      mark(it, { status: "running" });
      const { rebuildFlat } = await import("./headcoverStudio/rebuild");
      const blob = await rebuildFlat(job.studio, o.design.studio, 300);
      const name = o.design.suggestedFilename.replace(/\.[^.]+$/, "") + (blob.type === "image/jpeg" ? ".jpg" : ".png");
      const form = formFor(o, new File([blob], name, { type: blob.type || "image/png" }));
      sent = { after, design: o.designName, product: o.product, qty: o.quantity, company: job.company };
      setPending(job.approvalId, o.key, sent);   // kept until the answer is known, even if the tab closes
      window._isSubmittingOrder = true;
      let order = "";
      try {
        const { data } = await axios.post(submitUrl, form, { headers: { "Content-Type": "multipart/form-data" }, timeout: 0 });
        order = String(data?.order ?? data?.orderNumber ?? "").replace(/\D/g, "");
        if (!order) throw new Error("The server didn't say which order number it used.");
      } catch (e) {
        const code = e?.response?.status || 0;
        if (code >= 400 && code < 500) { setPending(job.approvalId, o.key, null); throw e; }   // turned down before anything was made
        await wait(20000);   // past the server's own short cache
        order = await findSentOrder(job.approvalId, job.company, sent).catch(() => "");
        if (!order) { mark(it, { status: "unsure", error: errText(e) }); continue; }
      } finally { window._isSubmittingOrder = false; }
      setDone(job.approvalId, o.key, order); setPending(job.approvalId, o.key, null);
      after = Math.max(after, Number(order));
      mark(it, { status: "done", order, error: await afterSaved(job.studio, job.designNo, o, order) });
    } catch (e) {
      console.warn("[batch orders]", o.label, e);
      mark(it, { status: "error", error: errText(e) });
    }
    if (i < job.orders.length - 1) await wait(Math.max(0, GAP - (Date.now() - began)));
  }
  const done = readDone(job.approvalId);
  if (job.allKeys.every((k) => done[k])) {   // every order in: off the portal inbox
    await axios.post(`${API_ROOT}/portal/admin/decide`, { alertId: job.approvalId, action: "dismiss" }, { withCredentials: true }).catch((e) => console.warn("Approval not cleared:", e));
  }
}
