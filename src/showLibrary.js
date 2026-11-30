import axios from "axios";
import { API_ROOT } from "./apiRoot";

/* The club logo library kept on this device, so the badge scanner shows logos with no signal.
   Everything lives in the browser's Cache Storage (plenty of room for a few thousand logos). */

const CACHE = "club-logos-v1";
const LIB_KEY = "/__club-library.json";
const META_KEY = "ms.clubLibraryMeta";
const logoKey = (domain) => `/__club-logo/${encodeURIComponent(domain)}`;

const ABBREV = { cc: "country club", gc: "golf club", gcc: "golf & country club", "g&cc": "golf & country club" };
const STOP = new Set(["the", "of", "at", "and", "&"]);

export function normalizeClub(text) {
  const t = String(text || "").toLowerCase().replace(/[^a-z0-9& ]/g, " ");
  return t.split(/\s+/).filter(Boolean).map((w) => ABBREV[w] || w).join(" ").trim();
}

function core(text) {
  return normalizeClub(text)
    .split(" ")
    .filter((w) => !STOP.has(w) && !["club", "country", "golf", "course", "links"].includes(w))
    .join(" ");
}

function cacheOk() {
  return typeof window !== "undefined" && "caches" in window;
}

export function libraryMeta() {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) || "null");
  } catch (_) {
    return null;
  }
}

export async function cachedLibrary() {
  if (!cacheOk()) return [];
  try {
    const c = await caches.open(CACHE);
    const hit = await c.match(LIB_KEY);
    return hit ? await hit.json() : [];
  } catch (_) {
    return [];
  }
}

/* Pull the whole library and every logo onto this device. Logos already here are skipped
   unless the server says they changed. */
export async function downloadLibrary(onProgress) {
  if (!cacheOk()) return { count: 0, error: "This browser can't keep logos offline." };
  const r = await axios.get(`${API_ROOT}/club-logos/library`, { withCredentials: true, timeout: 30000 });
  const rows = (r.data && r.data.clubs) || [];
  const c = await caches.open(CACHE);
  const old = await cachedLibrary();
  const oldStamp = Object.fromEntries(old.map((x) => [x.domain, `${x.logo}|${x.checked}|${x.source}`]));
  const todo = rows.filter((x) => x.logo_url && oldStamp[x.domain] !== `${x.logo}|${x.checked}|${x.source}`);
  let done = 0;
  const work = async (row) => {
    try {
      const img = await axios.get(API_ROOT + row.logo_url.replace(/^\/api/, ""), {
        responseType: "blob",
        withCredentials: true,
        timeout: 30000,
      });
      await c.put(logoKey(row.domain), new Response(img.data, { headers: { "Content-Type": img.data.type || "image/png" } }));
    } catch (_) {}
    done += 1;
    if (onProgress) onProgress(done, todo.length);
  };
  const queue = todo.slice();
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (queue.length) await work(queue.shift());
    })
  );
  await c.put(LIB_KEY, new Response(JSON.stringify(rows), { headers: { "Content-Type": "application/json" } }));
  const meta = { at: Date.now(), count: rows.filter((x) => x.logo_url).length };
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch (_) {}
  return meta;
}

export async function cachedLogoUrl(domain) {
  if (!cacheOk() || !domain) return "";
  try {
    const c = await caches.open(CACHE);
    const hit = await c.match(logoKey(domain));
    return hit ? URL.createObjectURL(await hit.blob()) : "";
  } catch (_) {
    return "";
  }
}

/* Find the badge's club in the on-device library. Company entries (Troon, Invited...) only
   answer when nothing better matches, since the badge names the actual course. */
export function matchLocal(rows, company, email) {
  const want = normalizeClub(company);
  const wantCore = core(company);
  const domain = String(email || "").split("@")[1] || "";
  let best = null;
  let bestScore = 0;
  for (const r of rows || []) {
    if (r.kind === "company") continue;
    let score = 0;
    if (domain && r.domain === domain.toLowerCase()) score = 10;
    for (const name of [r.name, r.listed_name]) {
      const have = normalizeClub(name);
      if (!have || !want) continue;
      if (have === want) score = Math.max(score, 9);
      else if (wantCore && core(name) === wantCore) score = Math.max(score, 8);
      else if (wantCore.length > 5 && core(name).includes(wantCore)) score = Math.max(score, 5);
    }
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  if (best) return best;
  return (rows || []).find((r) => r.kind === "company" && domain && r.domain === domain.toLowerCase()) || null;
}
