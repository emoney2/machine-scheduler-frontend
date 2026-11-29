// Headcover Studio outbox: saves waiting to go up (customer copy, flats, the presentation PDF), kept in this
// browser (IndexedDB) so a save made with no internet goes out by itself as soon as the device is back online.
const DB = "hcs-outbox", STORE = "jobs";

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: "id" }); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode), st = t.objectStore(STORE);
    const req = fn(st);
    t.oncomplete = () => { resolve(req && req.result); db.close(); };
    t.onerror = () => { reject(t.error); db.close(); };
  });
}

export const putJob = (j) => tx("readwrite", (st) => st.put(j));
export const deleteJob = (id) => tx("readwrite", (st) => st.delete(id));
export async function listJobs() {
  return ((await tx("readonly", (st) => st.getAll())) || []).sort((a, b) => a.createdAt - b.createdAt);
}

/** A link the customer can open: unguessable, made on the device so the QR code works before anything is uploaded. */
export function shareToken() {
  const b = new Uint8Array(15);
  (window.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => { b[i] = Math.floor(Math.random() * 256); });
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** True when an upload failed for lack of a connection (so the save waits), not because the server said no. */
export const isOffline = (e) => (typeof navigator !== "undefined" && navigator.onLine === false) || (e && !e.response && (e.code === "ERR_NETWORK" || e.message === "Network Error" || e.code === "ECONNABORTED"));
