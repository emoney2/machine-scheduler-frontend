/* Crash breadcrumbs for the tablet: the last steps the Studio took, kept in localStorage as it goes. When the page
   comes back after the browser killed it (no clean exit recorded), the trail is sent to the server once, so the
   step it died on can be seen. Light: a few small writes per action, nothing kept in memory. */
import axios from "axios";
import { API_ROOT } from "../apiRoot";

const KEY = "hcs-crumbs", RUN = "hcs-run";
let crumbs = [], runId = "", last = 0;

const mem = () => {
  const m = typeof performance !== "undefined" && performance.memory;
  return m ? Math.round(m.usedJSHeapSize / 1e6) + "/" + Math.round(m.jsHeapSizeLimit / 1e6) + "MB" : "";
};
const device = () => {
  const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  const m = ua.match(/; (KF[A-Z]+)|Silk\/[\d.]+|Android [\d.]+/g);
  return (m ? m.join(" ") : ua.slice(0, 60)).replace(/^; /, "");
};

/** Record a step: crumb("render", { i: 12, n: 120 }). */
export function crumb(step, info) {
  try {
    const now = Date.now();
    if (step === "render" && now - last < 1500) return;   // renders: at most one every 1.5 s
    last = now;
    crumbs.push({ t: new Date(now).toISOString().slice(11, 19), step, ...(info || {}), mem: mem() });
    if (crumbs.length > 40) crumbs = crumbs.slice(-40);
    localStorage.setItem(KEY, JSON.stringify({ run: runId, device: device(), ua: navigator.userAgent, screen: `${screen.width}x${screen.height}@${devicePixelRatio}`, deviceMemory: navigator.deviceMemory || null, crumbs }));
  } catch { /* storage full or blocked: never get in the way */ }
}

/** On load: send last run's trail if it didn't end cleanly, then start a new run. */
export function startCrashLog() {
  try {
    const prev = JSON.parse(localStorage.getItem(KEY) || "null"), lastRun = JSON.parse(localStorage.getItem(RUN) || "null");
    if (prev && lastRun && lastRun.id === prev.run && !lastRun.clean && prev.crumbs && prev.crumbs.length)
      axios.post(`${API_ROOT}/headcover-studio/crash-report`, { ...prev, reportedAt: new Date().toISOString() }, { withCredentials: true }).catch(() => {});
    runId = Math.random().toString(36).slice(2, 10);
    crumbs = [];
    localStorage.setItem(RUN, JSON.stringify({ id: runId, clean: false }));
    const clean = () => { try { localStorage.setItem(RUN, JSON.stringify({ id: runId, clean: true })); } catch { /* ignore */ } };
    const dirty = () => { try { localStorage.setItem(RUN, JSON.stringify({ id: runId, clean: false })); } catch { /* ignore */ } };
    window.addEventListener("pagehide", clean);   // leaving on purpose (navigating away, closing the tab)
    window.addEventListener("pageshow", dirty);
    crumb("open");
  } catch { /* ignore */ }
}
