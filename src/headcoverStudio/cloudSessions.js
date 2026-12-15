// Studio sessions on every device. Each browser keeps its own copy (sessions.js, IndexedDB) so the Studio works with no
// internet; every change is also sent up as a draft (StudioDrafts in Drive), and the Sessions list shows the drafts and
// the saved designs (D-numbers) from every device. Drafts are kept apart from saved designs, so a session being worked
// on never reaches a club's Client Portal: only "Save to customer folder" does that.
import axios from "axios";
import { API_ROOT } from "../apiRoot";

const cfg = { withCredentials: true, timeout: 120000 };
const PUSHED = "hcs-draft-pushed";   // id -> signature of the copy last sent up (so opening a session doesn't resend it)

const toUrl = (b) => (b ? new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(null); fr.readAsDataURL(b); }) : null);
const toBlob = async (u) => (u ? (await fetch(u)).blob() : null);

function pushedMap() { try { return JSON.parse(localStorage.getItem(PUSHED) || "{}"); } catch { return {}; } }
function setPushed(id, sig) {
  try { const m = pushedMap(); if (sig) m[id] = sig; else delete m[id]; localStorage.setItem(PUSHED, JSON.stringify(m)); } catch { /* private mode */ }
}

/** What a session holds, without the pictures' bytes: two copies with the same signature are the same session. */
export function recordSig(rec) {
  const b = (x) => (x ? `${x.size}.${x.type}` : "");
  return JSON.stringify([rec.name, rec.settings || {}, rec.designs || [], b(rec.logo), b(rec.course),
    Object.entries(rec.photos || {}).map(([k, v]) => [k, b(v)])]);
}

/** Local record (blobs) -> the JSON a draft holds (same shape as a saved session: pictures as data URLs). */
async function recordToJson(rec, shrinkPhoto) {
  const photos = {};
  for (const [k, b] of Object.entries(rec.photos || {})) photos[k] = await toUrl(await shrinkPhoto(b));
  return JSON.stringify({ v: 1, name: rec.name, thumb: rec.thumb || null, createdAt: rec.createdAt || null,
    logo: await toUrl(rec.logo), course: await toUrl(await shrinkPhoto(rec.course)), photos,
    settings: rec.settings || {}, designs: rec.designs || [] });
}

/** A draft or saved session from the server -> a local record (blobs), ready for saveSession / openRecord. */
export async function jsonToRecord(d, id, extra = {}) {
  const designs = d.designs || [];
  return { id, name: d.name || "Untitled session", createdAt: d.createdAt || Date.now(), updatedAt: d.updated || Date.now(),
    count: designs.length, locked: designs.filter((q) => q.locked).length, thumb: d.thumb || null,
    logo: await toBlob(d.logo), course: await toBlob(d.course),
    photos: Object.fromEntries(await Promise.all(Object.entries(d.photos || {}).map(async ([k, u]) => [k, await toBlob(u)]))),
    settings: { ...(d.settings || {}), ...extra }, designs };
}

/** Send a session up, unless this exact copy was already sent. -> "sent" | "same" | "stale" (another device is newer). */
export async function pushDraft(rec, shrinkPhoto) {
  const sig = recordSig(rec);
  if (pushedMap()[rec.id] === sig) return "same";
  const fd = new FormData();
  fd.append("id", rec.id); fd.append("name", rec.name || "Untitled session"); fd.append("updated", String(rec.updatedAt || Date.now()));
  fd.append("count", String(rec.count || 0)); fd.append("locked", String(rec.locked || 0));
  fd.append("designNo", (rec.settings && rec.settings.designNo) || "");
  fd.append("data", new Blob([await recordToJson(rec, shrinkPhoto)], { type: "application/json" }), "session.json");
  if (rec.thumb) { try { fd.append("thumb", await toBlob(rec.thumb), "thumb.jpg"); } catch { /* no picture */ } }
  const r = await axios.post(`${API_ROOT}/headcover-studio/draft`, fd, cfg);
  setPushed(rec.id, sig);
  return r.data && r.data.stale ? "stale" : "sent";
}

/** Opened from the server: that copy is already there, so it isn't sent back up until something changes. */
export const markPushed = (rec) => setPushed(rec.id, recordSig(rec));

export async function fetchDraft(id) {
  return (await axios.get(`${API_ROOT}/headcover-studio/draft/${encodeURIComponent(id)}`, cfg)).data;
}

export async function deleteDraft(id) {
  setPushed(id, null);
  try { await axios.delete(`${API_ROOT}/headcover-studio/draft/${encodeURIComponent(id)}`, cfg); } catch { /* offline: stays online */ }
}

/** Every device's sessions: { drafts: [{id, name, updated, count, locked, designNo}], saved: [{number, club, updated, count, locked}] } */
export async function fetchCloudLists() {
  const [d, s] = await Promise.allSettled([
    axios.get(`${API_ROOT}/headcover-studio/drafts`, cfg),
    axios.get(`${API_ROOT}/headcover-studio/studio-sessions`, cfg),
  ]);
  return {
    drafts: d.status === "fulfilled" ? d.value.data?.drafts || [] : null,
    saved: s.status === "fulfilled" ? s.value.data?.sessions || [] : null,
  };
}

/**
 * The Sessions list: this browser's sessions, plus every other device's drafts and saved designs, newest first.
 * kind: "local" (here; `newer` set when another device changed it since), "draft" (another device), "saved" (a D-number).
 */
export function mergeSessions(local, cloud) {
  const drafts = (cloud && cloud.drafts) || [], saved = (cloud && cloud.saved) || [];
  const byId = new Map(drafts.map((d) => [d.id, d]));
  const out = local.map((l) => { const d = byId.get(l.id); return { ...l, kind: "local", newer: d && d.updated > (l.updatedAt || 0) + 1000 ? d : null }; });
  const ids = new Set(local.map((l) => l.id));
  for (const d of drafts) {
    if (!d.id || ids.has(d.id)) continue;
    ids.add(d.id);
    out.push({ id: d.id, name: d.name, updatedAt: d.updated, count: d.count, locked: d.locked, designNo: d.designNo, kind: "draft" });
  }
  const covered = new Set(out.map((x) => x.designNo).filter(Boolean));
  for (const s of saved) {
    if (!s.number || covered.has(s.number) || ids.has(`n${s.number}`)) continue;
    out.push({ id: `n${s.number}`, name: s.club || s.number, updatedAt: Date.parse(s.updated) || 0, count: s.count, locked: s.locked,
      designNo: s.number, kind: "saved" });
  }
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
