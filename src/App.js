// === Section 1: Imports & Configuration ===
// File: frontend/src/App.js

import Scan from "./Scan";
import Material from "./Material";
import Departments from "./Departments";
import MaterialLog from "./MaterialLog";
import CutList from "./CutList";
import Ship from "./Ship";
import ShipmentsHistory from "./ShipmentsHistory";
import FurList from "./FurList";
import React, { useState, useEffect, useRef } from 'react';
import debounce from "lodash.debounce";
import axios from 'axios';
import { socket } from "./socketClient";
import Inventory from "./Inventory";
import InventoryOrdered from "./InventoryOrdered";
import { clearLoginToken, rememberKioskHome, savedKioskHome, startKioskSessionKeep } from "./axios-setup";
import Section9 from './Section9';
import OrderSubmission from './OrderSubmission';
import { subWorkDays, fmtMMDD } from './helpers';
import { Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom';
import ReorderPage from "./ReorderPage";
import ReorderBatchBanner from "./ReorderBatchBanner";
import OrderConfirmationPage from "./OrderConfirmationPage";
import EditCustomer from "./EditCustomer";
import throttle from 'lodash.throttle';
import ShipmentComplete from "./ShipmentComplete";
import BoxSelect from "./BoxSelect";
import Overview from "./Overview";
import NeedlepointTab from "./NeedlepointTab";
import DigitizingList from "./DigitizingList";
import KanbanQueue from "./KanbanQueue";
import KanbanWizard from "./KanbanWizard";
import KanbanCardPreview from "./KanbanCardPreview";
import KanbanScan from "./KanbanScan";
import KanbanOpen from "./KanbanOpen";
import KanbanGo from "./KanbanGo";
import KanbanScanPublic from "./KanbanScanPublic";
import KanbanPrint from "./KanbanPrint";
import SewingPriority from './SewingPriority';
import QueueTab from './QueueTab';
import SalesPortal from "./SalesPortal";
import PortalAdmin from "./PortalAdmin";
import PhotoStation from "./PhotoStation";
import HeadcoverStudio from "./HeadcoverStudio";
import TurntableBridge from "./TurntableBridge";
import MachineHome from "./MachineHome";
import MachineJob from "./MachineJob";
import MachineSensorTest from "./MachineSensorTest";
import { API_ROOT, getBackendOrigin, getLoginOrigin } from "./apiRoot";
import { FullscreenToggle, useMachineFullscreen } from "./useMachineFullscreen";
import { estimateRemainingMs, isPlaceholder, normalizeOrderId } from "./machineFloorUtils";
import { SewingCalendar } from "./SewingCalendar";
import {
  EmbroideryCalendar,
  ScheduleApprovals,
  ScheduleConflicts,
  SchedulingSettings,
} from "./ProductionSchedule";

window._isSubmittingOrder = false;







function routeNeedsLiveScheduler(pathname) {
  const path = String(pathname || "/").toLowerCase();
  if (path === "/") return true;
  if (path.startsWith("/machine")) return true;
  if (path.startsWith("/sewing-calendar")) return true;
  return false;
}

function sameJobOrder(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isActiveStage(stageLike) {
  const s = String(stageLike || '').toLowerCase();
  return s !== 'sewing' && s !== 'complete';
}

function reconcileManualState(prevManualState, allJobs) {
  const byId = new Map(allJobs.map(j => [j.id, j]));
  const activeIds = new Set(allJobs.filter(j => isActiveStage(j.Stage || j.stage)).map(j => j.id));

  // 1) prune anything missing or not active
  const pruned = prevManualState.filter(id => byId.has(id) && activeIds.has(id));

  // 2) append any active ids not already present
  for (const id of activeIds) {
    if (!pruned.includes(id)) pruned.push(id);
  }
  return pruned;
}


function isWeekend(d) {
  const day = d.getDay(); // 0=Sun,6=Sat
  return day === 0 || day === 6;
}

function nextBusinessDay(d) {
  const out = new Date(d);
  while (isWeekend(out)) {
    out.setDate(out.getDate() + 1);
  }
  return out;
}

/**
 * For UI only: Given an ISO start (the exact moment it was stamped),
 * show 8:30 AM local on the same day if that time is after the stamp,
 * else the NEXT business day at 8:30 AM.
 */
function displayClampTo830(iso) {
  if (!iso) return "";
  const raw = new Date(iso);

  // 8:30 AM local on that stamp's date
  const d830 = new Date(raw);
  d830.setHours(8, 30, 0, 0);

  let show = raw <= d830 ? d830 : nextBusinessDay(new Date(raw.setDate(raw.getDate() + 1)));
  // ensure 8:30 on the chosen day
  show.setHours(8, 30, 0, 0);
  // if that lands on a weekend, push to next weekday 8:30
  while (isWeekend(show)) {
    show.setDate(show.getDate() + 1);
    show.setHours(8, 30, 0, 0);
  }
  return show;
}




// console.log('→ REACT_APP_API_ROOT =', API_ROOT);

// Time helpers: normalize to ISO (UTC), display in Eastern

function isISO8601Z(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s);
}

const ET_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "2-digit",
  day: "2-digit",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const UTC_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "2-digit",
  day: "2-digit",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function formatWith(fmt, dtLike) {
  const d = typeof dtLike === "string" ? new Date(dtLike) : dtLike;
  if (!(d instanceof Date) || isNaN(d)) return "";
  const parts = fmt.formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")} ${get("dayPeriod")}`;
}

// Format a Date/string in America/New_York as "MM/DD h:mm AM/PM"
function fmtET(dtLike) {
  return formatWith(ET_FORMAT, dtLike);
}

// ---- Time formatting (display only) ---- export function formatLocalStamp(iso) { if (!iso) return ""; // accept Date, number, or string const d = typeof iso === "string" || typeof iso === "number" ? new Date(iso) : iso; if (isNaN(d)) return ""; // local parts const mm = String(d.getMonth() + 1).padStart(2, "0"); const dd = String(d.getDate()).padStart(2, "0"); let hh = d.getHours(); const mins = String(d.getMinutes()).padStart(2, "0"); const ampm = hh >= 12 ? "PM" : "AM"; hh = hh % 12 || 12; return ${mm}/${dd} ${hh}:${mins} ${ampm}; }

// Convert "M/D/YYYY H:MM AM/PM" (Eastern local text) → ISO (UTC) safely, DST-aware.
function etDisplayToISO(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}) (AM|PM)$/.exec(s?.trim() || "");
  if (!m) return null;
  let [, MM, DD, YYYY, hh, mm, ap] = m;
  const y = +YYYY, mon = +MM, d = +DD, min = +mm;
  let h = (+hh % 12) + (ap === "PM" ? 12 : 0);

  // Build a "naive UTC" ms from the ET wall time
  const naiveUtcMs = Date.UTC(y, mon - 1, d, h, min, 0);

  // Find ET offset (GMT-4 or GMT-5) at that date
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "shortOffset",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
  });
  const tzName = dtf.formatToParts(new Date(naiveUtcMs)).find(p => p.type === "timeZoneName")?.value || "GMT-05";
  const m2 = /GMT([+-]\d{1,2})/.exec(tzName);
  const offsetHours = m2 ? parseInt(m2[1], 10) : -5; // -4 or -5
  // ET local + (UTC - ET) => UTC
  const realUtcMs = naiveUtcMs - (offsetHours * 60 * 60 * 1000);

  return new Date(realUtcMs).toISOString();
}

// Normalize the sheet value: return ISO (UTC) no matter what we got.
function normalizeStart(val) {
  if (!val) return null;
  if (isISO8601Z(val)) return val;             // already ISO UTC
  const iso = etDisplayToISO(val);              // ET text → ISO
  if (iso) return iso;
  // Fallback: let JS parse (local), then convert to ISO
  const d = new Date(val);
  return isNaN(d) ? null : d.toISOString();
}


function QuickBooksRedirect() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next") || "/";
    window.location.href = `https://machine-scheduler-backend.onrender.com/quickbooks/login?next=${encodeURIComponent(next)}`;
  }, []);

  return <div>🔁 Redirecting to QuickBooks...</div>;
}

function BoxSelectGuard() {
  const location = useLocation();
  const st = location.state || {};

  // direct state from navigate()
  const picked = Array.isArray(st.selected) ? st.selected
               : Array.isArray(st.selectedIds) ? st.selectedIds
               : null;

  // fallback from sessionStorage (if route state got dropped)
  let persisted = null;
  try {
    persisted = JSON.parse(sessionStorage.getItem("ship.selected") || "null");
  } catch {}

  const fromStore = Array.isArray(persisted?.selected) ? persisted.selected : null;

  const hasSelection = (picked && picked.length > 0) || (fromStore && fromStore.length > 0);

  return hasSelection ? <BoxSelect /> : <Navigate to="/ship" replace />;
}


// send cookies on every API call so Flask session is preserved
axios.defaults.withCredentials = true;

// if any API response is 401, kick the browser to /login
// (redirect base is set below after API_ROOT is defined)
let BACKEND_ORIGIN_FOR_REDIRECT = '';
axios.interceptors.response.use(
  resp => resp,
  err => {
    if (err.response && err.response.status === 401) {
      clearLoginToken();
      const base = BACKEND_ORIGIN_FOR_REDIRECT || window.location.origin;
      const nextUrl = window.location.href.split("#")[0];
      window.location.href = `${base}/login?next=${encodeURIComponent(nextUrl)}`;
    }
    return Promise.reject(err);
  }
);

// CONFIGURATION
// Hosted Netlify uses same-origin /api (see apiRoot.js) so phone cookies work.
const BACKEND_ORIGIN = getBackendOrigin();
BACKEND_ORIGIN_FOR_REDIRECT = getLoginOrigin();

// WORK HOURS / HOLIDAYS
const WORK_START_HR  = 8;
const WORK_START_MIN = 30;
const WORK_END_HR    = 16;
const WORK_END_MIN   = 30;
const WEEKENDS       = [0,6];
const HOLIDAYS       = ['2025-01-01','2025-12-25'];

// COLOR CONSTANTS
const LIGHT_YELLOW  = '#FFF9C4';
const DARK_YELLOW   = '#FDD835';
const LIGHT_GREY    = '#ECEFF1';
const DARK_GREY     = '#616161';
const LIGHT_PURPLE  = '#E1BEE7';
const DARK_PURPLE   = '#6A1B9A';
const LIGHT_ORANGE  = '#FFE0B2';  // light orange for sample (qty 1) cards, same style as purple/grey
const DARK_ORANGE   = '#F57C00';
const LIGHT_BLUE    = '#E3F2FD';  // Shopify web orders (company name Shopify)
const DARK_BLUE     = '#1976D2';
const BUBBLE_START  = '#e0f7fa';
const BUBBLE_END    = '#ffe0b2';
const BUBBLE_DELIV  = '#c8e6c9';

const SCHEDULER_MACHINE_KEYS = ['machine1', 'machine2', 'machine3', 'machine4', 'machine5'];
const SCHEDULER_MACHINE_LABELS = {
  machine1: 'Machine 1 (1)',
  machine2: 'Machine 2 (6)',
  machine3: 'Machine 3 (6)',
  machine4: 'Machine 4 (6)',
  machine5: 'Machine 5 (6)',
};

function buildSchedulerColumnsTemplate() {
  return {
    queue: { title: 'Queue', jobs: [] },
    machine1: { title: 'Machine 1', headCount: 1, jobs: [] },
    machine2: { title: 'Machine 2', headCount: 6, jobs: [] },
    machine3: { title: 'Machine 3', headCount: 6, jobs: [] },
    machine4: { title: 'Machine 4', headCount: 6, jobs: [] },
    machine5: { title: 'Machine 5', headCount: 6, jobs: [] },
  };
}

export default function App() {
  const BACKEND_ORIGIN = getBackendOrigin();
  const [manualReorder, setManualReorder] = useState(false);

  // NEW: prevent overlapping combined fetches
  const combinedInFlightRef = useRef(false);
  const combinedPendingRef = useRef(false);

  // Keep last-seen hashes for delta polling
  const changesHashesRef = useRef({});
  const changesEmbRevRef = useRef(null);
  const changesReadyRef = useRef(false);
  const progressRef = useRef({});
  const [sessionChecked, setSessionChecked] = useState(false);

  // Log once on mount (optional — keeps your existing console signal)
  useEffect(() => {
    // console.log("🔔 App component mounted");
  }, []);

  // Session check + initial load: hit /ping first (cheap wake on Render), then
  // /combined. Running both at t=0 alongside Socket.IO and Section9 inventory
  // overloads a single worker and yields 502 + fake CORS errors.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ac = new AbortController();
        const to = setTimeout(() => ac.abort(), 8000);
        const res = await fetch(`${API_ROOT}/ping`, {
          method: "GET",
          credentials: "include",
          signal: ac.signal,
        });
        clearTimeout(to);
        if (cancelled) return;

        const ct = String(res.headers.get("content-type") || "").toLowerCase();
        if (res.status === 200 && !ct.includes("json")) {
          console.warn("⚠️ /api/ping returned HTML instead of JSON");
        } else if (res.status === 200) {
          // ok
        } else if (res.status === 401) {
          console.warn("🔒 /api/ping 401 — redirecting to backend login");
          const next = encodeURIComponent(window.location.href);
          window.location.href = `${getLoginOrigin()}/login?next=${next}`;
          return;
        } else {
          console.warn("⚠️ /api/ping unexpected status:", res.status);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn("🟡 /api/ping failed:", err?.message || err);
        }
      }
      if (!cancelled) setSessionChecked(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // ─── Section 1.5: Auto‐bump setup ────────────────────────────────────────────
  // Track last‐seen top job on each machine
  const prevMachine1Top = useRef({ id: null, ts: 0 });
  const prevMachine2Top = useRef({ id: null, ts: 0 });
  const prevMachine3Top = useRef({ id: null, ts: 0 });
  const prevMachine4Top = useRef({ id: null, ts: 0 });
  const prevMachine5Top = useRef({ id: null, ts: 0 });

  // (Legacy; safe if referenced elsewhere)
  const bumpedJobs = useRef(new Set());

  // NEW: prevent duplicate concurrent POSTs per job
  const bumpInFlight = useRef(new Set());

  // ── Write-guard to prevent snap-back after saving manual state ──
  const manualStateSaveInFlight   = useRef(false);
  const manualStateWriteGuardUntil = useRef(0);
  const MANUAL_STATE_GUARD_MS = 5000;
  const columnsRef = useRef(null);
  const linksRef = useRef({});
  const placeholdersRef = useRef([]);

  const isManualStateGuarded = () =>
    manualStateSaveInFlight.current ||
    Date.now() < manualStateWriteGuardUntil.current;

  const extendManualStateGuard = (ms = MANUAL_STATE_GUARD_MS) => {
    manualStateWriteGuardUntil.current = Math.max(
      manualStateWriteGuardUntil.current,
      Date.now() + ms
    );
  };

  // Which route are we on? (Scheduler is at "/")
  const location = useLocation();
  const stationHome = savedKioskHome();
  const openPath = (location.pathname || "/").replace(/\/$/, "") || "/";
  useEffect(() => {
    rememberKioskHome(location.pathname);
    return startKioskSessionKeep(API_ROOT, location.pathname);
  }, [location.pathname]);
  const isScheduler = location.pathname === "/";
  const needsScheduler = routeNeedsLiveScheduler(location.pathname);
  const path = (location.pathname || "/").toLowerCase();
  const isCompactNav = true;
  const isMachineFloor = path.startsWith("/machine/");
  const isSensorTest = path.startsWith("/machine-sensor");
  const isSewingTv = path === "/sewing-calendar/tv";
  const isTurntableBridge = path === "/turntable-bridge";
  const hideChrome = isMachineFloor || isSensorTest || isSewingTv || isTurntableBridge;
  const { isFullscreen, toggle: toggleFullscreen } = useMachineFullscreen(isMachineFloor);

  const prevM1Top = useRef(null);
  const prevM2Top = useRef(null);
  const prevM3Top = useRef(null);
  const prevM4Top = useRef(null);
  const prevM5Top = useRef(null);

  // Send a new start time when needed
  // >>> REPLACE your entire bumpJobStartTime with this <<<
  // Posts a real "now" timestamp for the top job's Order #
  // (No overwrite: server is idempotent and will no-op if already set)
  const bumpJobStartTime = async (jobId) => {
    try {
      const findJobById = () => {
        for (const key of [...SCHEDULER_MACHINE_KEYS, 'queue']) {
          const hit = (columns?.[key]?.jobs || []).find((j) => j.id === jobId);
          if (hit) return hit;
        }
        return null;
      };

      const job = findJobById();
      if (!job) return;

      // Our jobs use `id` for Order #
      const orderNumber = String(job?.id ?? "").trim();
      if (!orderNumber) {
        console.warn("[start-stamp] skipped (no Order #) for id:", jobId);
        return;
      }


      const iso = new Date().toISOString();

      const resp = await axios.post(`${API_ROOT}/updateStartTime`, {
        orderNumber,
        startTime: iso,
      });

      if (resp?.data?.ok && resp?.data?.wrote) {
        console.log(`[start-stamp] wrote start for #${orderNumber} →`, iso);
      } else {
        console.log(
          `[start-stamp] no-op (already set?) for #${orderNumber} — server said:`,
          resp?.data
        );
      }
    } catch (err) {
      const code = err?.response?.status;
      const msg  = err?.response?.data?.error || err?.message || String(err);
      console.error(`[start-stamp] failed for jobId=${jobId} →`, code, msg);

      // If session expired, your global axios 401 interceptor will redirect to /login,
      // but we log a clear banner too so it’s obvious in the UI console.
      if (code === 401) {
        console.warn(
          "[start-stamp] 401 Unauthorized — you’ve likely been logged out. You’ll be redirected to login."
        );
      }
      // let the watcher retry on the next refresh
    }
  };



  // live sheet data
  const [orders, setOrders]                 = useState([]);
  const [embroideryList, setEmbroideryList] = useState([]);

  // Persisted placeholders
  const [placeholders, setPlaceholders] = useState(() =>
    JSON.parse(localStorage.getItem('placeholders') || '[]')
  );
  useEffect(() => {
    localStorage.setItem('placeholders', JSON.stringify(placeholders));
  }, [placeholders]);

  // ─── Core columns state, with fixed headCount baked into the title ───────────
  const [columns, setColumns] = useState(buildSchedulerColumnsTemplate);
  useEffect(() => {
    columnsRef.current = columns;
  }, [columns]);
  useEffect(() => {
    placeholdersRef.current = placeholders;
  }, [placeholders]);
  const [links, setLinks]           = useState(() => {
    try { return JSON.parse(localStorage.getItem('jobLinks') || '{}'); }
    catch { return {}; }
  });
  useEffect(() => {
    linksRef.current = links;
  }, [links]);
  const [syncStatus, setSyncStatus] = useState('');


  // Auto-fill machines handler
  const handleAutoFill = async () => {
    if (!columns) return;
    
    try {
      // Prepare data for backend
      const payload = {
        queue: columns.queue.jobs || [],
        machine1: columns.machine1.jobs || [],
        machine2: columns.machine2.jobs || [],
        machine3: columns.machine3.jobs || [],
        machine4: columns.machine4.jobs || [],
        machine5: columns.machine5.jobs || [],
        machine1_headCount: columns.machine1.headCount || 1,
        machine2_headCount: columns.machine2.headCount || 6,
        machine3_headCount: columns.machine3.headCount || 6,
        machine4_headCount: columns.machine4.headCount || 6,
        machine5_headCount: columns.machine5.headCount || 6,
      };
      
      const res = await axios.post(API_ROOT + '/autoFillMachines', payload, {
        withCredentials: true
      });
      
      if (res.data.status === 'ok') {
        // Update columns with the new state
        setColumns(prev => {
          const next = {
            ...prev,
            queue: { ...prev.queue, jobs: res.data.queue || [] },
            machine1: { ...prev.machine1, jobs: res.data.machine1 || [] },
            machine2: { ...prev.machine2, jobs: res.data.machine2 || [] },
            machine3: { ...prev.machine3, jobs: res.data.machine3 || [] },
            machine4: { ...prev.machine4, jobs: res.data.machine4 || [] },
            machine5: { ...(prev.machine5 || { title: 'Machine 5', headCount: 6 }), jobs: res.data.machine5 || [] },
          };

          SCHEDULER_MACHINE_KEYS.forEach((key) => {
            next[key].jobs = scheduleMachineJobs(
              next[key].jobs,
              SCHEDULER_MACHINE_LABELS[key]
            );
          });
          
          return next;
        });
        
        // Save the new state to backend
        const manualState = {
          machine1: res.data.machine1.map(j => j.id),
          machine2: res.data.machine2.map(j => j.id),
          machine3: (res.data.machine3 || []).map(j => j.id),
          machine4: (res.data.machine4 || []).map(j => j.id),
          machine5: (res.data.machine5 || []).map(j => j.id),
          placeholders: placeholders
        };
        
        await axios.post(API_ROOT + '/manualState', manualState, {
          withCredentials: true
        });
        
        console.log(`✅ Auto-filled: ${res.data.moves_made?.length || 0} jobs moved`);
      }
    } catch (err) {
      console.error("Error auto-filling machines:", err);
      alert("Failed to auto-fill machines: " + (err.response?.data?.error || err.message));
    }
  };

  // Sync button handler for Section9: do a full combined reload
  const handleSync = async () => {
    try {
      setSyncStatus('Syncing…');
      await fetchAllCombined();
      setSyncStatus('Synced');
    } catch (e) {
      console.warn('Sync failed:', e?.message || e);
      setSyncStatus('Sync failed');
    } finally {
      setTimeout(() => setSyncStatus(''), 1500);
    }
  };


  // Modal form state
  const [showModal, setShowModal] = useState(false);
  const [ph, setPh] = useState({
    id:          null,
    company:     '',
    quantity:    '',
    stitchCount: '',
    inHand:      '',
    dueType:     'Hard Date'
  });

  // Real-time updates listener
  useEffect(() => {
    if (!isScheduler) return;
    // Always keep queue due-date sorted immediately after any change.
    // sortQueue returns a new array, so compare job identity, not the array.
    setColumns(prev => {
      const current = prev?.queue?.jobs || [];
      const sorted = sortQueue(current);
      if (sameJobOrder(sorted, current)) return prev;
      return {
        ...prev,
        queue: { ...prev.queue, jobs: sorted }
      };
    });
  }, [isScheduler, columns.queue.jobs]);



// Listen for just-startTime updates, splice machine1 only
useEffect(() => {
  if (!socket) return;

  let layoutTimer = null;
  const scheduleLayoutRefresh = () => {
    if (isManualStateGuarded()) return;
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      refreshMachineLayout();
    }, 1500);
  };
  const onStartTimeUpdated = (payload) => {
    if (isManualStateGuarded()) return;
    const iso = payload?.startTime;
    const oid = payload?.orderNumber || payload?.orderId;
    if (!iso || !oid) return;
    setColumns((prev) => patchJobStart(prev, oid, iso));
  };
  const onLinksUpdated = (payload) => {
    if (isManualStateGuarded()) return;
    setColumns((prev) => applyLinksToColumns(prev, payload));
  };

  socket.on("startTimeUpdated", onStartTimeUpdated);
  socket.on("manualStateUpdated", scheduleLayoutRefresh);
  socket.on("linksUpdated", onLinksUpdated);
  socket.on("ordersUpdated", scheduleLayoutRefresh);
  socket.on("orderUpdated", scheduleLayoutRefresh);
  const dropFinishedJob = (orderId) => {
    const want = normalizeOrderId(orderId);
    if (!want) return;
    setColumns((prev) => {
      if (!prev) return prev;
      const next = { ...prev };
      for (const key of [...SCHEDULER_MACHINE_KEYS, "queue"]) {
        const col = next[key];
        if (!col?.jobs) continue;
        next[key] = {
          ...col,
          jobs: col.jobs.filter((j) => normalizeOrderId(j.id) !== want),
        };
      }
      return next;
    });
  };
  const onEmbroideryFinished = (payload) => {
    dropFinishedJob(payload?.orderId);
  };
  const onEmbroideryProgress = (payload) => {
    const oid = normalizeOrderId(payload?.orderId);
    const done = Number(payload?.completedQty);
    const qty = Number(payload?.quantity);
    const qtyReached =
      !!payload?.embroideryComplete ||
      (Number.isFinite(done) && Number.isFinite(qty) && qty > 0 && done >= qty);
    if (qtyReached) {
      dropFinishedJob(payload?.orderId);
      return;
    }
    if (!oid || !Number.isFinite(done)) return;

    const rawId = String(payload?.orderId || oid);
    progressRef.current = {
      ...(progressRef.current || {}),
      [rawId]: done,
      [oid]: done,
    };

    const cols = columnsRef.current;
    let found = false;
    if (cols) {
      for (const key of ["queue", ...SCHEDULER_MACHINE_KEYS]) {
        if ((cols[key]?.jobs || []).some((j) => normalizeOrderId(j.id) === oid)) {
          found = true;
          break;
        }
      }
    }
    if (!found) return;

    setColumns((prev) => patchColumnsProgress(prev, [{
      id: oid,
      completedQty: done,
      avgCycleMs: Number(payload?.avgCycleMs) || 0,
      lastRunAt: payload?.lastRunAt || "",
      recentRuns: Array.isArray(payload?.recentRuns) ? payload.recentRuns : null,
    }]));
  };
  socket.on("embroideryFinished", onEmbroideryFinished);
  socket.on("embroideryProgressUpdated", onEmbroideryProgress);
  return () => {
    clearTimeout(layoutTimer);
    socket.off("startTimeUpdated", onStartTimeUpdated);
    socket.off("manualStateUpdated", scheduleLayoutRefresh);
    socket.off("linksUpdated", onLinksUpdated);
    socket.off("ordersUpdated", scheduleLayoutRefresh);
    socket.off("orderUpdated", scheduleLayoutRefresh);
    socket.off("embroideryFinished", onEmbroideryFinished);
    socket.off("embroideryProgressUpdated", onEmbroideryProgress);
  };
}, [socket]);

// === Section 2: Helpers ===
function isHoliday(dt) {
  return dt instanceof Date &&
         !isNaN(dt) &&
         HOLIDAYS.includes(dt.toISOString().slice(0,10));
}

function isWorkday(dt) {
  return dt instanceof Date &&
         !isNaN(dt) &&
         !WEEKENDS.includes(dt.getDay()) &&
         !isHoliday(dt);
}

function clampToWorkHours(dt) {
  let d = new Date(dt);
  while (
    !isWorkday(d) ||
    d.getHours() < WORK_START_HR ||
    (d.getHours() === WORK_START_HR && d.getMinutes() < WORK_START_MIN)
  ) {
    d.setDate(d.getDate() + 1);
    d.setHours(WORK_START_HR, WORK_START_MIN, 0, 0);
  }
  if (
    d.getHours() > WORK_END_HR ||
    (d.getHours() === WORK_END_HR && d.getMinutes() >= WORK_END_MIN)
  ) {
    d.setDate(d.getDate() + 1);
    d.setHours(WORK_START_HR, WORK_START_MIN, 0, 0);
    return clampToWorkHours(d);
  }
  return d;
}

function addWorkTime(start, ms) {
  let remaining = ms;
  let current   = clampToWorkHours(start);
  while (remaining > 0) {
    const endOfDay = new Date(current);
    endOfDay.setHours(WORK_END_HR, WORK_END_MIN, 0, 0);
    const free = endOfDay.getTime() - current.getTime();
    if (free <= 0) {
      current = clampToWorkHours(new Date(current.setDate(current.getDate() + 1)));
    } else if (remaining <= free) {
      current   = new Date(current.getTime() + remaining);
      remaining = 0;
    } else {
      remaining -= free;
      current    = new Date(endOfDay);
    }
  }
  return current;
}

function fmtDT(dtLike) {
  return formatWith(UTC_FORMAT, dtLike);
}


// Parse "Embroidery Start Time" from the sheet into a reliable ISO string
function parseEmbroideryStart(val) {
  if (val == null || val === '') return '';

  if (typeof val === 'string') {
    let s = val.trim().replace(/\s*T\s*/, 'T');

    // 1) ISO (with or without stray space before T)
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s;

    // 2) M/D/YYYY H:MM AM/PM
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (m) {
      let [, mo, da, yr, hh, mm, ap] = m;
      mo = +mo; da = +da; yr = +yr; hh = +hh; mm = +mm;
      if (/pm/i.test(ap) && hh < 12) hh += 12;
      if (/am/i.test(ap) && hh === 12) hh = 0;
      const dt = new Date(yr, mo - 1, da, hh, mm, 0, 0);
      return isNaN(dt) ? '' : dt.toISOString();
    }

    // 3) M/D H:MM AM/PM  (assume current year)
    m = s.match(/^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (m) {
      let [, mo, da, hh, mm, ap] = m;
      const yr = new Date().getFullYear();
      mo = +mo; da = +da; hh = +hh; mm = +mm;
      if (/pm/i.test(ap) && hh < 12) hh += 12;
      if (/am/i.test(ap) && hh === 12) hh = 0;
      const dt = new Date(yr, mo - 1, da, hh, mm, 0, 0);
      return isNaN(dt) ? '' : dt.toISOString();
    }

    // 4) ⛔️ Explicitly reject ambiguous short forms that cause the 10/22 issue
    //    e.g., "10/22" or "10/25" or "10/22/25" (2-digit year) — treat as invalid
    if (/^\d{1,2}\/\d{1,2}(\/\d{2})?$/.test(s)) {
      return '';
    }

    // 5) Final fallback — try native Date, but only if it yields a full ISO reliably
    const dt = new Date(s);
    return isNaN(dt) ? '' : dt.toISOString();
  }

  // Google/Sheets numeric date serial
  if (typeof val === 'number' && isFinite(val)) {
    const ms = Math.round((val - 25569) * 86400000); // 1899-12-30 epoch
    return new Date(ms).toISOString();
  }

  // Final fallback
  const dt = new Date(val);
  return isNaN(dt) ? '' : dt.toISOString();
}

function parseDueDate(d) {
  if (d === null || d === undefined || d === '') return null;

  // Already a Date?
  if (d instanceof Date) return isNaN(d) ? null : d;

  // Google/Sheets serial date (number)
  if (typeof d === 'number' && isFinite(d)) {
    const base = new Date(1899, 11, 30); // Excel/Sheets epoch
    const dt = new Date(base.getTime() + d * 24 * 60 * 60 * 1000);
    return isNaN(dt) ? null : dt;
  }

  const s = String(d).trim();
  if (!s) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s);

  const parts = s.split(/[\/\-]/);
  if (parts.length >= 2) {
    const mo = +parts[0], da = +parts[1];
    const yr = parts.length >= 3 ? +parts[2] : new Date().getFullYear();
    if (!isNaN(mo) && !isNaN(da) && !isNaN(yr)) {
      const dt = new Date(yr, mo - 1, da);
      return isNaN(dt) ? null : dt;
    }
  }

  const dt = new Date(s);
  return isNaN(dt) ? null : dt;
}


function addWorkDays(start, days) {
  let d = new Date(start), added = 0;
  while (added < days) {
    d.setDate(d.getDate() + 1);
    if (isWorkday(d)) added++;
  }
  return d;
}

// fmtMMDD and subWorkDays are imported from './helpers' — remove local duplicates.

// === Artwork / Image Helpers ===
function extractDriveId(url) {
  if (!url) return '';
  try {
    const m1 = url.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
    if (m1) return m1[1];
    const idParam = new URL(url).searchParams.get('id');
    if (idParam) return idParam;
  } catch (_) {}
  return '';
}

// Backend thumbnail proxy — public drive.google.com/thumbnail fails for private
// / shared-drive JR production flats (broken <img> on queue cards).
function toPreviewUrl(originalUrl /*, v */) {
  if (!originalUrl) return '';
  const id = extractDriveId(originalUrl);
  if (!id) {
    // If it's already a direct image URL, just use it.
    if (/\.(png|jpe?g|webp|gif)(\?|$)/i.test(originalUrl)) return originalUrl;
    return '';
  }
  return `${API_ROOT}/drive/thumbnail?fileId=${encodeURIComponent(id)}&sz=w160`;
}

// Full view: open the original link if it’s already a direct image,
// otherwise use Drive’s inline viewer (no proxy).
function toFullViewUrl(originalUrl /*, v */) {
  if (!originalUrl) return '';
  const id = extractDriveId(originalUrl);
  if (!id) return originalUrl;
  // Use Drive file viewer URL
  return `https://drive.google.com/file/d/${id}/view`;
}



function openArtwork(originalUrl, v) {
  const url = toFullViewUrl(originalUrl, v);
  if (url) window.open(url, '_blank', 'noopener,noreferrer');
}



// --- Queue sort: Due Date asc, then Order # asc ---
function sortQueue(list) {
  const toTS = (raw) => {
    // Accepts values like "1/2", "01/02", "1/02", "MM/DD[/YYYY]" or Date/ISO
    if (!raw) return Number.POSITIVE_INFINITY;
    // Already a Date?
    if (raw instanceof Date && !isNaN(raw)) return raw.getTime();

    const s = String(raw).trim();
    if (!s) return Number.POSITIVE_INFINITY;

    // If it already looks like ISO, try Date parse
    if (/\d{4}-\d{2}-\d{2}/.test(s)) {
      const d = new Date(s);
      return isNaN(d) ? Number.POSITIVE_INFINITY : d.getTime();
    }

    // Handle M/D or M/D/YY(YY) → normalize to current year if missing
    const m = s.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?$/);
    if (m) {
      let [_, mm, dd, yy] = m;
      mm = String(mm).padStart(2, "0");
      dd = String(dd).padStart(2, "0");
      if (!yy) {
        // no year → use this year
        yy = String(new Date().getFullYear());
      } else if (yy.length === 2) {
        // 2-digit year → 20YY
        yy = "20" + yy;
      }
      const d = new Date(`${yy}-${mm}-${dd}T00:00:00`);
      return isNaN(d) ? Number.POSITIVE_INFINITY : d.getTime();
    }

    const d = new Date(s);
    return isNaN(d) ? Number.POSITIVE_INFINITY : d.getTime();
  };

  const getDue = (job) =>
    job.dueDate ?? job.due ?? job["Due Date"] ?? job.due_date ?? null;

  const getOrderNum = (job) => {
    // prefer numeric Order # if possible
    const raw =
      job.id ??
      job.orderId ??
      job["Order #"] ??
      job.order ??
      job.order_number ??
      "";
    const n = Number(String(raw).replace(/[^0-9.-]/g, ""));
    return isNaN(n) ? null : n;
  };

  const isSample = (job) => Number(job.quantity) === 1;

  // Make a copy before sorting to avoid mutating original arrays
  // Samples (qty 1) at top of queue, then due date asc, then order # asc
  return [...(list || [])].sort((a, b) => {
    const aSample = isSample(a);
    const bSample = isSample(b);
    if (aSample !== bSample) return aSample ? -1 : 1; // samples first

    const aTS = toTS(getDue(a));
    const bTS = toTS(getDue(b));
    if (aTS !== bTS) return aTS - bTS; // earlier date first

    const aN = getOrderNum(a);
    const bN = getOrderNum(b);

    // If both numeric, sort numerically; else fallback to string compare
    if (aN != null && bN != null) return aN - bN;

    const aS =
      String(
        a.id ??
          a.orderId ??
          a["Order #"] ??
          a.order ??
          a.order_number ??
          ""
      ).toLowerCase();
    const bS =
      String(
        b.id ??
          b.orderId ??
          b["Order #"] ??
          b.order ??
          b.order_number ??
          ""
      ).toLowerCase();
    if (aS < bS) return -1;
    if (aS > bS) return 1;
    return 0;
  });
}


// === Section 3: Scheduling & Late (using embroidery_start) ===
function scheduleMachineJobs(jobs, machineKey = '') {
  const BUFFER_MS = 30 * 60 * 1000;

  // Accept either a label ("Machine 1 (1)") or a number (1 or 6)
  let headCount = 6;
  if (typeof machineKey === 'number') {
    headCount = Number(machineKey) || 6;
  } else if (String(machineKey).toLowerCase().includes('(1)')) {
    headCount = 1;
  }

  // console.log(`🧵 Scheduling for ${machineKey} → ${headCount} heads`);
  let prevEnd = null;
  let startedReal = false;

  return jobs.map((job) => {
    const next = { ...job };
    const isPh = isPlaceholder(next);
    const isTopReal = !isPh && !startedReal;
    if (!isPh) startedReal = true;

    // 1) Compute late cutoff for this job
    const due = parseDueDate(next.due_date);
    let cutoff = null;
    if (due) {
      const eedDay = subWorkDays(due, 6);
      cutoff = new Date(eedDay);
      cutoff.setHours(WORK_END_HR, WORK_END_MIN, 0, 0);
    }
    // 2) Determine start time
    let startIso = null;
    let start;

    if (isTopReal) {
      // Top job: use sheet start if present, else actual now (no clamp)
      const sheetIso = next.embroidery_start ? normalizeStart(next.embroidery_start) : null;
      if (sheetIso) {
        startIso = sheetIso;
        start = new Date(sheetIso);
      } else {
        start = new Date();
        startIso = start.toISOString();
      }
    } else {
      // Job 1..N: always chain from previous job's end + 30 min buffer
      const base = (prevEnd instanceof Date && !isNaN(prevEnd)) ? prevEnd : new Date();
      const buffered = new Date(base.getTime() + BUFFER_MS);
      start = clampToWorkHours(buffered);
      startIso = start.toISOString();
    }

    // Persist ISO on the job for consistent display/calcs
    next.start_date = startIso;


    // 3) Remaining work: observed +N cycle time if we have it, else stitches/30k
    const completed = Math.max(0, Number(next.completedQty) || 0);
    const remaining = Math.max(0, (Number(next.quantity) || 0) - completed);
    const runMs = estimateRemainingMs(
      next.stitch_count,
      remaining,
      headCount,
      next.avgCycleMs
    );

    // In-progress top job: remaining clock starts from now so the end is elastic
    const remainingFrom =
      isTopReal && completed > 0 ? new Date() : start;
    const end = addWorkTime(remainingFrom, runMs);

    // 4) Assign computed times to a copy so unchanged cards can skip rendering
    next._rawStart = start;
    next._rawEnd   = end;
    next.start     = fmtET(start);
    next.end       = fmtET(end);
    next.piecesLeft = remaining;
    next.delivery  = fmtMMDD(addWorkDays(end, 6));
    next.isLate = cutoff instanceof Date && !isNaN(cutoff) && end > cutoff;

    // 5) Advance tracker
    prevEnd = end;

    return next;
  });
}

function patchColumnsProgress(prev, updates) {
  if (!prev || !updates?.length) return prev;
  const byId = new Map(updates.map((u) => [normalizeOrderId(u.id), u]));
  const next = { ...prev };
  const machines = [];
  let changed = false;

  for (const key of ["queue", ...SCHEDULER_MACHINE_KEYS]) {
    const jobs = prev[key]?.jobs || [];
    let colChanged = false;
    const mapped = jobs.map((j) => {
      const u = byId.get(normalizeOrderId(j.id));
      if (!u) return j;
      const done = Number(u.completedQty);
      if (!Number.isFinite(done)) return j;
      colChanged = true;
      changed = true;
      return {
        ...j,
        completedQty: done,
        avgCycleMs: Number(u.avgCycleMs) || j.avgCycleMs || 0,
        lastRunAt: u.lastRunAt || j.lastRunAt || "",
        recentRuns: Array.isArray(u.recentRuns) ? u.recentRuns : j.recentRuns,
      };
    });
    if (!colChanged) continue;
    next[key] = { ...prev[key], jobs: mapped };
    if (SCHEDULER_MACHINE_KEYS.includes(key)) machines.push(key);
  }

  if (!changed) return prev;
  machines.forEach((key) => {
    next[key] = {
      ...next[key],
      jobs: scheduleMachineJobs(next[key].jobs, SCHEDULER_MACHINE_LABELS[key]),
    };
  });
  return next;
}

function patchJobStart(prev, orderNumber, iso) {
  const oid = normalizeOrderId(orderNumber);
  if (!prev || !oid || !iso) return prev;
  for (const key of ["queue", ...SCHEDULER_MACHINE_KEYS]) {
    const jobs = prev[key]?.jobs || [];
    const idx = jobs.findIndex((j) => normalizeOrderId(j.id) === oid);
    if (idx === -1) continue;
    const job = jobs[idx];
    if (job.embroidery_start === iso) return prev;
    const mapped = jobs.slice();
    mapped[idx] = { ...job, embroidery_start: iso, start_date: iso };
    const next = { ...prev, [key]: { ...prev[key], jobs: mapped } };
    if (SCHEDULER_MACHINE_KEYS.includes(key)) {
      next[key] = {
        ...next[key],
        jobs: scheduleMachineJobs(next[key].jobs, SCHEDULER_MACHINE_LABELS[key]),
      };
    }
    return next;
  }
  return prev;
}

function applyLinksToColumns(prev, map) {
  if (!prev || !map || typeof map !== "object" || Array.isArray(map)) return prev;
  const next = { ...prev };
  let changed = false;
  for (const key of ["queue", ...SCHEDULER_MACHINE_KEYS]) {
    const jobs = prev[key]?.jobs || [];
    let colChanged = false;
    const mapped = jobs.map((j) => {
      const linked = map[j.id] || null;
      if ((j.linkedTo || null) === (linked || null)) return j;
      colChanged = true;
      return { ...j, linkedTo: linked };
    });
    if (!colChanged) continue;
    changed = true;
    next[key] = { ...prev[key], jobs: mapped };
  }
  return changed ? next : prev;
}

// === Section 4: Link Utilities ===
function loadLinks() {
  try {
    return JSON.parse(localStorage.getItem('jobLinks') || '{}');
  } catch {
    return {};
  }
}

function saveLinks(map) {
  localStorage.setItem('jobLinks', JSON.stringify(map));
}

function getChain(jobs, id) {
  const fwd = {}, rev = {};
  jobs.forEach(j => {
    if (j.linkedTo) {
      fwd[j.id]    = j.linkedTo;
      rev[j.linkedTo] = j.id;
    }
  });

  // find root of the chain
  let root = id;
  while (rev[root]) {
    root = rev[root];
  }

  // build the chain array
  const chain = [];
  let cur = root;
  while (cur) {
    chain.push(cur);
    cur = fwd[cur];
  }
  return chain;
}

// Cache Drive versions client-side so we don't re-fetch them every refresh
const metaVersionsRef = useRef(
  (() => {
    try { return JSON.parse(localStorage.getItem('driveVerCache') || '{}'); }
    catch { return {}; }
  })()
);
const saveDriveVerCache = () => {
  try { localStorage.setItem('driveVerCache', JSON.stringify(metaVersionsRef.current)); }
  catch {}
};


// ─── Section 5: Fetch Helpers + Combined Fetch Each 20 Seconds ─────────────────

// Two flags (for the top status bar if you have one):
// • isLoading = true whenever any fetch is in flight
// • hasError   = true if the most recent fetch attempt failed
const [isLoading, setIsLoading] = useState(false);
const [hasError,   setHasError]   = useState(false);

// NEW: show a yellow overlay on Scheduler while manualState is loading
const [isManualLoading, setIsManualLoading] = useState(false);

// One-at-a-time background worker for Drive meta versions
const metaWorkerBusyRef = useRef(false);
const pendingMetaIdsRef = useRef(new Set());
const inflightMetaIdsRef = useRef(new Set()); // avoid re-requesting IDs already being fetched

const kickMetaWorker = () => {
  if (metaWorkerBusyRef.current) return;
  metaWorkerBusyRef.current = true;

  const run = async () => {
    // Pull & clear the current queue
    const ids = Array.from(pendingMetaIdsRef.current);
    pendingMetaIdsRef.current.clear();
    if (!ids.length) { metaWorkerBusyRef.current = false; return; }

    // Fetch in small chunks
    const versionsBatch = {};
    const chunkSize = 20; // smaller chunks return faster/more reliably

    for (let i = 0; i < ids.length; i += chunkSize) {
      const batch = ids.slice(i, i + chunkSize);

      // Mark these as inflight so we don't enqueue them again mid-flight
      batch.forEach(id => inflightMetaIdsRef.current.add(id));

      try {
        const { data } = await axios.post(
          API_ROOT + '/drive/metaBatch',
          { ids: batch },
          { timeout: 20000 } // client > server(4s) — prevents 10s client-side cancels
        );
        if (data && data.versions) Object.assign(versionsBatch, data.versions);
      } catch (e) {
        console.warn('metaBatch worker chunk skipped:', e?.message || e);
      } finally {
        // Always clear inflight markers for this chunk
        batch.forEach(id => inflightMetaIdsRef.current.delete(id));
      }
    }

    // Save any new versions locally
    if (Object.keys(versionsBatch).length) {
      Object.entries(versionsBatch).forEach(([id, v]) => {
        if (v) metaVersionsRef.current[id] = v;
      });
      saveDriveVerCache();

      // Upgrade artwork URLs in place
      setColumns(prev => {
        if (!prev) return prev;
        const next = {
          queue:    { ...prev.queue,    jobs: [...prev.queue.jobs]    },
          machine1: { ...prev.machine1, jobs: [...prev.machine1.jobs] },
          machine2: { ...prev.machine2, jobs: [...prev.machine2.jobs] },
          machine3: { ...prev.machine3, jobs: [...prev.machine3.jobs] },
          machine4: { ...prev.machine4, jobs: [...prev.machine4.jobs] },
          machine5: { ...(prev.machine5 || { title: 'Machine 5', headCount: 6, jobs: [] }), jobs: [...(prev.machine5?.jobs || [])] },
        };
        const upgrade = (job) => {
          if (!job?.imageFileId) return;
          const v = metaVersionsRef.current[job.imageFileId];
          if (!v) return;
          const newUrl = toPreviewUrl(job.imageLink, v);
          if (newUrl && newUrl !== job.artworkUrl) job.artworkUrl = newUrl;
        };
        next.queue.jobs.forEach(upgrade);
        SCHEDULER_MACHINE_KEYS.forEach((key) => next[key].jobs.forEach(upgrade));
        return next;
      });
    }

    metaWorkerBusyRef.current = false;

    // If new IDs arrived while we worked, run again after idle
    if (pendingMetaIdsRef.current.size) {
      const defer = window.requestIdleCallback || ((fn) => setTimeout(fn, 600));
      defer(run);
    }
  };

  const defer = window.requestIdleCallback || ((fn) => setTimeout(fn, 800));
  defer(run);
};
// ─── Step 5A: “Core” fetchOrdersEmbroLinks – build columns based on latest orders/embroidery/links
const fetchOrdersEmbroLinksCore = async () => {
  setIsLoading(true);
  setHasError(false);

  try {
    // 1) Fetch everything in a single round-trip (long timeout for Render cold start)
    let combinedRes;
    try {
      combinedRes = await axios.get(API_ROOT + '/combined?scope=scheduler', { timeout: 90000 });
    } catch (firstErr) {
      console.warn("🟡 /combined first attempt failed, retrying in 5s…", firstErr?.message || firstErr);
      await new Promise(r => setTimeout(r, 5000));
      combinedRes = await axios.get(API_ROOT + '/combined?scope=scheduler', { timeout: 90000 });
    }
    const payload = combinedRes?.data;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("combined returned non-JSON (check the API proxy)");
    }
    if (payload.error && !(payload.orders || []).length) {
      throw new Error(String(payload.error));
    }
    const ordersRes   = { data: payload.orders || [] };
    const embRes      = { data: payload.embroideryList || [] };
    const linksRes    = { data: payload.links || {} };

    // Drop sewing/complete. Quantity Made on Embroidery List is often the
    // planned job size, so do not hide cards just because completed qty
    // matches Quantity. Status COMPLETE is the sheet's real done signal.
    let orders = (ordersRes.data || []).filter(o => {
      const stage = String(o['Stage'] || '').toLowerCase();
      if (stage === 'sewing' || stage === 'complete' || stage === 'completed') return false;
      const embSt = String(o['Embroidery List Status'] || '').trim().toUpperCase();
      if (embSt === 'COMPLETE') return false;
      return true;
    });
    const embList = embRes.data || [];
    let linksData = linksRes.data || {};

    // 3) Filter out any doNotRelink entries
    const doNotRelink = JSON.parse(localStorage.getItem('doNotRelink') || '[]');
    linksData = Object.fromEntries(
      Object.entries(linksData)
        .filter(([key, val]) =>
          !doNotRelink.includes(key) && !doNotRelink.includes(val)
        )
    );

    // 4) Build a map of all jobs (orders only)
    const jobById = {};
    const driveIdsToPublicize = [];
    const liveColsEarly = columnsRef.current || columns;
    const prevProgress = {};
    for (const key of ["queue", ...SCHEDULER_MACHINE_KEYS]) {
      for (const j of liveColsEarly?.[key]?.jobs || []) {
        const k = normalizeOrderId(j?.id);
        if (!k) continue;
        const done = Math.max(0, Number(j.completedQty) || 0);
        const prev = prevProgress[k];
        if (!prev || done > (prev.completedQty || 0)) {
          prevProgress[k] = {
            completedQty: done,
            avgCycleMs: Math.max(0, Number(j.avgCycleMs) || 0),
            lastRunAt: String(j.lastRunAt || ""),
            recentRuns: Array.isArray(j.recentRuns) ? j.recentRuns : [],
          };
        }
      }
    }

    orders.forEach(o => {
      const sid = String(o['Order #'] || '').trim();
      if (!sid) return;

      // Persisted start time (from Production Orders)
      const persistedStart = parseEmbroideryStart(o['Embroidery Start Time']);

      // Artwork link (from Production Orders → Image)
      const rawImageLink = o['Image'] || '';
      const fileId = extractDriveId(rawImageLink);
      if (fileId) driveIdsToPublicize.push(fileId);

      // Materials used by this job (for D/T/M Material status on scheduler card)
      const matList = [
        o['Material1'], o['Material2'], o['Material3'], o['Material4'], o['Material5'],
        o['Back Material'], o['Fur Color']
      ].filter(Boolean).map(s => String(s).trim()).filter(Boolean);

      const nk = normalizeOrderId(sid);
      const fromApi = Math.max(0, Number(o['Embroidery Completed Qty']) || 0);
      const fromPrev = prevProgress[nk] || {};
      jobById[sid] = {
        id:               sid,
        company:          o['Company Name'] || '',
        product:          o['Product'] || '',
        design:           o['Design'] || '',
        quantity:         +o['Quantity'] || 0,
        completedQty:     Math.max(fromApi, fromPrev.completedQty || 0),
        avgCycleMs:       Math.max(0, Number(o['Embroidery Avg Cycle Ms']) || fromPrev.avgCycleMs || 0),
        lastRunAt:        String(o['Embroidery Last Run At'] || fromPrev.lastRunAt || '').trim(),
        recentRuns:       Array.isArray(o['Embroidery Recent Runs'])
          ? o['Embroidery Recent Runs']
          : (fromPrev.recentRuns || []),
        stitch_count:     +o['Stitch Count'] || 0,
        due_date:         o['Due Date'] || '',
        due_type:         o['Hard Date/Soft Date'] || '',
        embroidery_start: persistedStart,
        start_date:       persistedStart,
        status:           o['Stage'] || '',
        // Merged on server from Cut List (see /api/combined); Stage can lag behind this.
        cutStatus:        o['Cut Status'] || o['Cut status'] || '',
        threadColors:     o['Threads'] || '',
        imageLink:        rawImageLink,
        imageFileId:      fileId || '',
        materials:        matList,
        // artworkUrl is set AFTER we fetch (or recall) version tokens
        machineId:        'queue',
        linkedTo:         linksData[sid] || null
      };
    });

    // 5) Render immediately, using any locally cached versions (no blocking)
    const uniqueIds = Array.from(new Set(driveIdsToPublicize));
    Object.values(jobById).forEach(job => {
      const cachedV = job.imageFileId ? metaVersionsRef.current[job.imageFileId] : '';
      job.artworkUrl = toPreviewUrl(job.imageLink, cachedV || '');
    });

    // 🔁 Fire-and-forget (SINGLE-FLIGHT): enqueue missing versions and let the worker handle them.
    const idsToFetch = uniqueIds.filter(id =>
      !metaVersionsRef.current[id] &&               // not already known
      !inflightMetaIdsRef.current.has(id) &&        // not currently fetching
      !pendingMetaIdsRef.current.has(id)            // not already queued
    );

    if (idsToFetch.length) {
      idsToFetch.forEach(id => pendingMetaIdsRef.current.add(id));
      kickMetaWorker();
    }

    const liveCols = columnsRef.current || columns;

    // 6) Initialize newCols from current columns (retaining headCount)
    const newCols = {
      queue:    { ...liveCols.queue,    jobs: [] },
      machine1: { ...liveCols.machine1, jobs: [] },
      machine2: { ...liveCols.machine2, jobs: [] },
      machine3: { ...(liveCols.machine3 || { title: 'Machine 3', headCount: 6 }), jobs: [] },
      machine4: { ...(liveCols.machine4 || { title: 'Machine 4', headCount: 6 }), jobs: [] },
      machine5: { ...(liveCols.machine5 || { title: 'Machine 5', headCount: 6 }), jobs: [] },
    };

    SCHEDULER_MACHINE_KEYS.forEach((key) => {
      liveCols[key].jobs.forEach(job => {
        if (jobById[job.id]) jobById[job.id].machineId = key;
      });
    });

    // 8) Distribute jobs into newCols
    Object.values(jobById).forEach(job => {
      if (SCHEDULER_MACHINE_KEYS.includes(job.machineId)) {
        const key = job.machineId;
        job.machineId = SCHEDULER_MACHINE_LABELS[key];
        newCols[key].jobs.push(job);
      } else {
        newCols.queue.jobs.push(job);
      }
    });

    // 9) Sort queue by due_date
    newCols.queue.jobs.sort((a, b) => {
      const da = parseDueDate(a.due_date);
      const db = parseDueDate(b.due_date);
      if (da && db) return da - db;
      if (da) return -1;
      if (db) return 1;
      return 0;
    });

    // 10) Re-run scheduleMachineJobs with machine labels so head counts are correct
    SCHEDULER_MACHINE_KEYS.forEach((key) => {
      newCols[key].jobs = scheduleMachineJobs(
        newCols[key].jobs,
        SCHEDULER_MACHINE_LABELS[key]
      );
    });

    // 11) Return the updated columns
    return newCols;
  } catch (err) {
    console.error('❌ fetchOrdersEmbroLinksCore error', err);
    setHasError(true);
    return columns;
  } finally {
    setIsLoading(false);
  }
};
// ─── Section 5B: fetchManualState only ───────────────────────────────────────────
// ─── Section 5B: fetchManualState only (GUARDED) ───────────────────────────────
const fetchManualStateCore = async (previousCols) => {
  try {
    // If a save just happened (or is happening), skip applying GETs to avoid snap-back
    if (isManualStateGuarded()) {
      console.log("[manual-state] skip GET (write in-flight or guarded)");
      return columnsRef.current || previousCols;
    }

    // Robust fetch with one quick retry and longer timeout.
    const attempt = (ms) => axios.get(API_ROOT + '/manualState', { timeout: ms });

    let msData;
    try {
      ({ data: msData } = await attempt(25000));
    } catch (e1) {
      console.warn('manualState first attempt failed:', e1?.message || e1);
      await new Promise(r => setTimeout(r, 500));
      try {
        ({ data: msData } = await attempt(45000));
      } catch (e2) {
        console.error('manualState second attempt failed:', e2?.message || e2);
        return previousCols;
      }
    }

    // Guard again immediately before applying, in case a save occurred during the GET
    if (isManualStateGuarded()) {
      console.log("[manual-state] skip APPLY (write in-flight or guarded)");
      return columnsRef.current || previousCols;
    }

    // 2) Overwrite local placeholders state
    setPlaceholders(msData.placeholders || []);

    // 3) Extract machine column IDs
    const cols = Array.isArray(msData.machineColumns)
      ? msData.machineColumns
      : [[], [], [], [], []];

    const machine1Ids = cols[0] || [];
    const machine2Ids = cols[1] || [];
    const machine3Ids = cols[2] || [];
    const machine4Ids = cols[3] || [];
    const machine5Ids = cols[4] || [];

    // 4) Build a unified pool of all active, non-placeholder jobs
    const pool = [
      ...previousCols.queue.jobs,
      ...SCHEDULER_MACHINE_KEYS.flatMap((key) => previousCols[key].jobs),
    ];

    const byId = new Map(pool.map(j => [j.id, { ...j, machineId: 'queue' }]));

    // 5) Start fresh columns; everything begins in the queue
    const mergedCols = {
      queue:    { ...previousCols.queue,    jobs: [] },
      machine1: { ...previousCols.machine1, jobs: [] },
      machine2: { ...previousCols.machine2, jobs: [] },
      machine3: { ...(previousCols.machine3 || { title: 'Machine 3', headCount: 6 }), jobs: [] },
      machine4: { ...(previousCols.machine4 || { title: 'Machine 4', headCount: 6 }), jobs: [] },
      machine5: { ...(previousCols.machine5 || { title: 'Machine 5', headCount: 6 }), jobs: [] },
    };

    // Seed queue with all jobs initially (will be pulled out as we place them)
    mergedCols.queue.jobs = Array.from(byId.values());

    // Helper to pull an id from queue into a target machine in saved order
    function pullToMachine(id, machineKey) {
      const idx = mergedCols.queue.jobs.findIndex(j => j.id === id);
      if (idx !== -1) {
        const [jobObj] = mergedCols.queue.jobs.splice(idx, 1);
        jobObj.machineId = machineKey;
        mergedCols[machineKey].jobs.push(jobObj);
      }
    }

    // 6) Place machine1 ids in exact saved order
    machine1Ids.forEach(id => pullToMachine(id, 'machine1'));
    machine2Ids.forEach(id => pullToMachine(id, 'machine2'));
    machine3Ids.forEach(id => pullToMachine(id, 'machine3'));
    machine4Ids.forEach(id => pullToMachine(id, 'machine4'));
    machine5Ids.forEach(id => pullToMachine(id, 'machine5'));

    // 7.5) Any placeholders that are not explicitly on a machine stay in queue
    (msData.placeholders || []).forEach(ph => {
      const onMachine = [machine1Ids, machine2Ids, machine3Ids, machine4Ids, machine5Ids].some((ids) =>
        ids.includes(ph.id)
      );
      if (!onMachine && !mergedCols.queue.jobs.some(j => j.id === ph.id)) {
        mergedCols.queue.jobs.push(ph);
      }
    });

    // 7.6) Sort queue by due date for readability (machines keep saved order)
    mergedCols.queue.jobs.sort((a, b) => {
      const da = new Date(a.dueDate || a.delivery || 0);
      const db = new Date(b.dueDate || b.delivery || 0);
      return da - db;
    });

    // 8) Re-run scheduling on machines (timing only; order stays as placed)
    SCHEDULER_MACHINE_KEYS.forEach((key) => {
      mergedCols[key].jobs = scheduleMachineJobs(
        mergedCols[key].jobs,
        SCHEDULER_MACHINE_LABELS[key]
      );
    });

    return mergedCols;

  } catch (err) {
    console.error('❌ fetchManualStateCore error', err);
    throw err;
  }
};


  // ─── Section 5C: Combined “fetchAll” that first loads orders/embroidery/links, THEN applies manualState ─────
  const fetchAllCombined = async () => {
    // ⛔ if user is submitting an order, skip ALL reloads
    if (window._isSubmittingOrder) {
      console.log("⏸ fetchAllCombined skipped (submitting order)");
      return;
    }

    if (isManualStateGuarded()) {
      console.log("⏸ fetchAllCombined skipped (manual-state guarded)");
      return;
    }

    if (combinedInFlightRef.current) {
      combinedPendingRef.current = true;
      return;
    }
    combinedInFlightRef.current = true;

    try {
      // ✅ Step 1: build scheduler columns using the EXISTING proven pipeline
      const cols = await fetchOrdersEmbroLinksCore();

      // ✅ Step 2: apply manualState on top (machines + placeholders)
      const finalCols = await fetchManualStateCore(cols);

      // ✅ Step 3: commit once (drop if user dragged while we were fetching)
      if (isManualStateGuarded()) {
        console.log("⏸ fetchAllCombined discard (manual-state guarded after fetch)");
        return;
      }
      setColumns(finalCols);
      columnsRef.current = finalCols;
    } catch (err) {
      console.warn("fetchAllCombined failed", err?.message || err);
    } finally {
      combinedInFlightRef.current = false;
      if (combinedPendingRef.current && !window._isSubmittingOrder && !isManualStateGuarded()) {
        combinedPendingRef.current = false;
        fetchAllCombined();
      } else {
        combinedPendingRef.current = false;
      }
    }
  };

  // Column order only. Does not re-read Production Orders.
  const refreshMachineLayout = async () => {
    if (window._isSubmittingOrder || isManualStateGuarded()) return;
    if (combinedInFlightRef.current) return;
    const base = columnsRef.current;
    if (!base?.queue) return;
    try {
      const finalCols = await fetchManualStateCore(base);
      if (isManualStateGuarded() || !finalCols) return;
      setColumns(finalCols);
      columnsRef.current = finalCols;
    } catch (err) {
      console.warn("manual layout refresh failed", err?.message || err);
    }
  };



  // ─── Section 5D: Load the board on scheduler/machine pages, then poll lightly ─────────────
  useEffect(() => {
    if (!sessionChecked || !needsScheduler) return;

    let canceled = false;
    fetchAllCombined();

    async function pollChanges() {
      try {
        const url  = `${API_ROOT}/changes`;
        const res  = await fetch(url, {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) return; // silent skip on transient errors
        let data = null;
        try {
          data = await res.json();
        } catch (e) {
          console.warn("changes returned non-JSON", e);
          return;
        }

        const serverHashes = data?.hashes || {};
        const serverProg = data?.progress || {};
        const prevHashes   = changesHashesRef.current || {};
        const embRev = data?.embRev;

        // First answer establishes a baseline. An empty memory is not "everything changed".
        if (!changesReadyRef.current) {
          changesHashesRef.current = serverHashes;
          progressRef.current = serverProg;
          if (embRev != null) changesEmbRevRef.current = embRev;
          changesReadyRef.current = true;
          return;
        }

        // Figure out if the sheet itself changed (not just a piece count)
        let somethingChanged = false;
        if (embRev != null && changesEmbRevRef.current != null && embRev !== changesEmbRevRef.current) {
          somethingChanged = true;
        }
        if (embRev != null) changesEmbRevRef.current = embRev;

        // changed/added
        if (!somethingChanged) {
          for (const [oid, h] of Object.entries(serverHashes)) {
            if (prevHashes[oid] !== h) { somethingChanged = true; break; }
          }
        }
        // removed
        if (!somethingChanged) {
          for (const oid of Object.keys(prevHashes)) {
            if (!(oid in serverHashes)) { somethingChanged = true; break; }
          }
        }

        changesHashesRef.current = serverHashes;

        if (somethingChanged) {
          progressRef.current = serverProg;
          await fetchAllCombined();
          return;
        }

        // Catch a drag that the socket missed. This reads two cells, not the order sheet.
        refreshMachineLayout();

        // While the socket is up, piece counts arrive on embroideryProgressUpdated.
        // A cached /changes payload can be behind that and would paint the old count.
        if (socket && socket.connected) return;

        // Piece counts only. Never walk a count backward: /changes can be
        // a few seconds behind the socket that already painted the +1.
        const prevProg = progressRef.current || {};
        const ids = new Set([...Object.keys(prevProg), ...Object.keys(serverProg)]);
        const updates = [];
        const merged = { ...prevProg };
        ids.forEach((oid) => {
          const nextQty = Number(serverProg[oid] || 0);
          const prevQty = Number(prevProg[oid] || 0);
          if (nextQty > prevQty) {
            merged[oid] = nextQty;
            updates.push({ id: oid, completedQty: nextQty });
          }
        });
        progressRef.current = merged;
        if (updates.length) {
          setColumns((prev) => patchColumnsProgress(prev, updates));
        }
      } catch (e) {
        // swallow brief hiccups
      }
    }

    const handle = setInterval(() => {
      if (!canceled && !window._isSubmittingOrder) pollChanges();
    }, 180000);

    return () => {
      canceled = true;
      clearInterval(handle);
    };
  }, [sessionChecked, needsScheduler]);

  // Daily kiosk reset. If the computer sleeps through 2 AM, the suspended timer
  // fires when it wakes; turning off only the attached TV does not affect it.
  useEffect(() => {
    if (!isScheduler) return;
    const now = new Date();
    const nextRefresh = new Date(now);
    nextRefresh.setHours(2, 0, 0, 0);
    if (nextRefresh <= now) nextRefresh.setDate(nextRefresh.getDate() + 1);
    const handle = setTimeout(() => window.location.reload(), nextRefresh - now);
    return () => clearTimeout(handle);
  }, [isScheduler]);

// ─── Section 5E: Estimated start on the top job until floor Start / first +N ───
useEffect(() => {
  if (!isScheduler) return;

  const maybeStamp = (top, ref) => {
    if (!top) { ref.current = null; return; }

    const hasStart = !!top?.embroidery_start;
    const key = String(top?.id ?? "").trim();
    if (!key) { ref.current = null; return; }

    if (!hasStart && !bumpInFlight.current.has(key)) {
      bumpInFlight.current.add(key);
      bumpJobStartTime(top.id)
        .catch(() => { /* transient: retry next tick */ })
        .finally(() => bumpInFlight.current.delete(key));
    }
    ref.current = key;
  };

  maybeStamp(columns?.machine1?.jobs?.[0], prevM1Top);
  maybeStamp(columns?.machine2?.jobs?.[0], prevM2Top);
  maybeStamp(columns?.machine3?.jobs?.[0], prevM3Top);
  maybeStamp(columns?.machine4?.jobs?.[0], prevM4Top);
  maybeStamp(columns?.machine5?.jobs?.[0], prevM5Top);
}, [isScheduler, columns?.machine1?.jobs, columns?.machine2?.jobs, columns?.machine3?.jobs, columns?.machine4?.jobs, columns?.machine5?.jobs]);


// === Section 6: Placeholder Management ===

// Populate edit modal
const editPlaceholder = (job) => {
  setPh(job);
  setShowModal(true);
};

// Add or update a placeholder and persist to server
const submitPlaceholder = async (e) => {
  if (e?.preventDefault) e.preventDefault();

  let updated, newPh;

  if (ph.id) {
    // editing existing
    updated = placeholders.map(p => p.id === ph.id ? ph : p);
  } else {
    // creating new
    newPh = {
      id:           `ph-${Date.now()}`,
      company:      ph.company,
      quantity:     Number(ph.quantity),
      stitchCount:  Number(ph.stitchCount),
      inHand:       ph.inHand,
      dueType:      ph.dueType,
      start:        '',
      end:          '',
      delivery:     '',
      isLate:       false,
      linkedTo:     null,
      machineId:    'queue',
      threadColors: ''
    };
    updated = [...placeholders, newPh];
  }

  // 1) persist full manual state
  const manualState = {
    machine1: columns.machine1.jobs.map(j => j.id),
    machine2: columns.machine2.jobs.map(j => j.id),
    machine3: columns.machine3.jobs.map(j => j.id),
    machine4: columns.machine4.jobs.map(j => j.id),
    machine5: (columns.machine5?.jobs || []).map(j => j.id),
    placeholders: updated
  };
  try {
    await axios.post(API_ROOT + '/manualState', manualState);
    setPlaceholders(updated);

    // 2) re-fetch authoritative combined state
    await fetchAllCombined();

  } catch (err) {
    console.error("Error saving placeholder:", err);
  }

  // 3) close modal & reset form
  setShowModal(false);
  setPh({ id:null, company:'', quantity:'', stitchCount:'', inHand:'', dueType:'Hard Date' });
};

// Remove placeholder
const removePlaceholder = async (id) => {
  // 1) compute new placeholders list
  const cleaned = placeholders.filter(p => p.id !== id);
  setPlaceholders(cleaned);

  // 2) persist updated manual state from the live board, not a stale render
  const liveCols = columnsRef.current || columns;
  const manualState = {
    machine1:     liveCols.machine1.jobs.map(j => j.id),
    machine2:     liveCols.machine2.jobs.map(j => j.id),
    machine3:     liveCols.machine3.jobs.map(j => j.id),
    machine4:     liveCols.machine4.jobs.map(j => j.id),
    machine5:     (liveCols.machine5?.jobs || []).map(j => j.id),
    placeholders: cleaned
  };
  try {
    await axios.post(API_ROOT + '/manualState', manualState);

    // 3) re-fetch authoritative combined state
    await fetchAllCombined();

  } catch (err) {
    console.error("Error removing placeholder:", err);
  }
};

// === Section 7: toggleLink (with “do-not-relink” logic) ===

// A helper that persists our “do-not-relink” set in localStorage
const addToDoNotRelink = (jobId) => {
  const existing = JSON.parse(localStorage.getItem('doNotRelink') || '[]');
  if (!existing.includes(jobId)) {
    localStorage.setItem('doNotRelink', JSON.stringify([...existing, jobId]));
  }
};

const toggleLink = async (colId, idx) => {
  const liveCols = columnsRef.current || columns;
  const jobs = Array.from(liveCols[colId].jobs);
  const job  = jobs[idx];
  const next = jobs[idx + 1];

  // Build a new links map
  const newLinks = { ...(linksRef.current || links) };
  if (job.linkedTo === next?.id) {
    // unlink: RECORD this jobId so we don't re‐link it on refresh
    delete newLinks[job.id];
    addToDoNotRelink(job.id);
  } else if (next) {
    // link: ensure it's not marked “do not relink”
    const doNot = JSON.parse(localStorage.getItem('doNotRelink') || '[]');
    if (!doNot.includes(job.id)) {
      newLinks[job.id] = next.id;
    }
  }

  // Persist to server
  try {
    await axios.post(API_ROOT + '/links', newLinks);
  } catch (err) {
    console.error('❌ failed to save links to server', err);
  }

  // Update local state immediately
  setLinks(newLinks);

  // Reflect in the UI
  jobs[idx] = { ...job, linkedTo: newLinks[job.id] || null };
  setColumns((cols) => ({
    ...cols,
    [colId]: { ...cols[colId], jobs },
  }));
};


// === Section 8: Drag & Drop Handler (with Chain-aware Moves & shared manualState + placeholders) ===
function updatePrevTopRef(prevRef, oldTop, newTop) {
  if (oldTop !== newTop) {
    // Clear the old reference if the top job changed
    prevRef.current = { id: null, ts: 0 };
  }
}

// Heuristic: jobs that should NOT be treated as draggables (must mirror Section9 filters)
function isNonDraggable(job) {
  const isPlaceholder =
    job?.placeholder === true || job?.isPlaceholder === true || job?.type === 'placeholder';

  const status = String(job?.status || '').trim().toLowerCase();
  const notActive = status === 'complete' || status === 'sewing';

  const prod = String(job?.product ?? job?.Product ?? '').toLowerCase();
  const isTowel = prod.includes('towel');
  const isNeedlepoint = prod.replace(/\s+/g, '').includes('needlepoint');

  return isPlaceholder || notActive || isTowel || isNeedlepoint;
}


// Convert a react-beautiful-dnd visual index (counts only draggables) to an index in the full array
function visualToActualIndex(fullList, visualIdx) {
  let seen = 0;
  for (let i = 0; i < fullList.length; i++) {
    if (!isNonDraggable(fullList[i])) {
      if (seen === visualIdx) return i;
      seen++;
    }
  }
  return fullList.length; // append if visualIdx is at/after the end
}

// NEW: set start time when assigning to a machine, not via "top" watcher
async function maybeSetStartTimeOnAssign(job) {
  try {
    if (job && !job.embroidery_start) {
      await bumpJobStartTime(job.id);
    }
  } catch (e) {
    console.warn("Failed to set start time on assign:", e?.message || e);
  }
}

const onDragEnd = async (result) => {
  extendManualStateGuard(MANUAL_STATE_GUARD_MS);

  const { source, destination, draggableId } = result;
  if (!destination) return;

  const srcCol = source.droppableId;
  const dstCol = destination.droppableId;
  const srcIdxVisual = source.index;       // visual index among draggables
  const dstIdxVisual = destination.index;  // visual index among draggables

  if (srcCol === dstCol && srcIdxVisual === dstIdxVisual) return;

  const cur = columnsRef.current || columns;

  // 1) Extract the full chain from the source column
  const srcJobs = Array.from(cur[srcCol].jobs);
  const chainIds = getChain(srcJobs, draggableId);
  const chainJobs = chainIds.map(id => srcJobs.find(j => j.id === id));

  // Remove chain from source list (works against the full list incl. placeholders)
  const newSrcJobs = srcJobs.filter(j => !chainIds.includes(j.id));

  // 2) If reordering within the same column:
  if (srcCol === dstCol) {
    // Translate destination index from visual → actual within this list
    const insertAt = visualToActualIndex(newSrcJobs, dstIdxVisual);

    // Insert the already-removed chain back into this same list
    newSrcJobs.splice(insertAt, 0, ...chainJobs);

    // Remember the manual order you intended (by IDs, in the full list order)
    const desiredOrder = newSrcJobs.map(j => j.id);

    // Compute times/metadata, but **don’t** let scheduling change order
    const scheduled = srcCol === 'queue'
      ? sortQueue(newSrcJobs)
      : scheduleMachineJobs(
          newSrcJobs,
          SCHEDULER_MACHINE_LABELS[srcCol] || 'Machine 2 (6)'
        );

    // 🔒 Preserve the manual order you just set
    const indexOf = new Map(desiredOrder.map((id, i) => [id, i]));
    const updatedJobs = [...scheduled].sort(
      (a, b) => (indexOf.get(a.id) ?? 1e9) - (indexOf.get(b.id) ?? 1e9)
    );

    const nextCols = {
      ...cur,
      [srcCol]: { ...cur[srcCol], jobs: updatedJobs }
    };

    setColumns(nextCols);
    columnsRef.current = nextCols;

    const oldTop1 = cur.machine1.jobs[0]?.id || null;
    const oldTop2 = cur.machine2.jobs[0]?.id || null;
    const oldTop3 = cur.machine3.jobs[0]?.id || null;
    const oldTop4 = cur.machine4.jobs[0]?.id || null;
    const oldTop5 = cur.machine5?.jobs?.[0]?.id || null;
    const newTop1 = nextCols.machine1.jobs[0]?.id || null;
    const newTop2 = nextCols.machine2.jobs[0]?.id || null;
    const newTop3 = nextCols.machine3.jobs[0]?.id || null;
    const newTop4 = nextCols.machine4.jobs[0]?.id || null;
    const newTop5 = nextCols.machine5?.jobs?.[0]?.id || null;

    updatePrevTopRef(prevMachine1Top, oldTop1, newTop1);
    updatePrevTopRef(prevMachine2Top, oldTop2, newTop2);
    updatePrevTopRef(prevMachine3Top, oldTop3, newTop3);
    updatePrevTopRef(prevMachine4Top, oldTop4, newTop4);
    updatePrevTopRef(prevMachine5Top, oldTop5, newTop5);
    prevMachine1Top.current = newTop1;
    prevMachine2Top.current = newTop2;
    prevMachine3Top.current = newTop3;
    prevMachine4Top.current = newTop4;
    prevMachine5Top.current = newTop5;

    const manualState = {
      machine1: nextCols.machine1.jobs.map(j => j.id),
      machine2: nextCols.machine2.jobs.map(j => j.id),
      machine3: nextCols.machine3.jobs.map(j => j.id),
      machine4: nextCols.machine4.jobs.map(j => j.id),
      machine5: (nextCols.machine5?.jobs || []).map(j => j.id),
      placeholders: placeholdersRef.current
    };
    try {
      manualStateSaveInFlight.current = true;
      await axios.post(API_ROOT + '/manualState', manualState);
      extendManualStateGuard(MANUAL_STATE_GUARD_MS);
    } catch (err) {
      console.error('❌ manualState save failed (same-col reorder)', err);
    } finally {
      manualStateSaveInFlight.current = false;
    }
    setManualReorder(true);
    return;
  }

  // 3) Cross-column move: build the destination jobs array
  const dstJobs = Array.from(cur[dstCol].jobs);
  const movedJobs = chainJobs.map(job => ({
    ...job,
    machineId: dstCol === 'queue' ? 'queue' : dstCol,
    ...(dstCol === 'queue' && {
      start: '', end: '', delivery: '',
      _rawStart: null, _rawEnd: null,
      isLate: false, linkedTo: null
    })
  }));

  // Translate visual destination index → actual array index in destination
  const insertAt = visualToActualIndex(dstJobs, dstIdxVisual);
  dstJobs.splice(insertAt, 0, ...movedJobs);

  // 4) If dropping into queue, unlink the chain from links
  if (dstCol === 'queue') {
    const pruned = { ...links };
    chainIds.forEach(id => delete pruned[id]);
    Object.keys(pruned).forEach(key => {
      if (chainIds.includes(pruned[key])) delete pruned[key];
    });
    saveLinks(pruned);
    setLinks(pruned);
  }

  // 5) Assemble and reschedule all columns
  const nextCols = {
    ...cur,
    [srcCol]: { ...cur[srcCol], jobs: newSrcJobs },
    [dstCol]: { ...cur[dstCol], jobs: dstJobs }
  };

  const machineKeyLabels = { ...SCHEDULER_MACHINE_LABELS };

  prevMachine1Top.current = nextCols.machine1.jobs[0]?.id || null;
  prevMachine2Top.current = nextCols.machine2.jobs[0]?.id || null;
  prevMachine3Top.current = nextCols.machine3.jobs[0]?.id || null;
  prevMachine4Top.current = nextCols.machine4.jobs[0]?.id || null;
  prevMachine5Top.current = nextCols.machine5?.jobs?.[0]?.id || null;

  SCHEDULER_MACHINE_KEYS.forEach(machine => {
    nextCols[machine].jobs = scheduleMachineJobs(
      nextCols[machine].jobs,
      machineKeyLabels[machine]
    );
  });

  // 🔒 Preserve manual order for machine columns after scheduling
  if (srcCol !== 'queue') {
    const srcDesired = newSrcJobs.map(j => j.id);
    const srcIndex = new Map(srcDesired.map((id, i) => [id, i]));
    nextCols[srcCol].jobs = [...nextCols[srcCol].jobs].sort(
      (a, b) => (srcIndex.get(a.id) ?? 1e9) - (srcIndex.get(b.id) ?? 1e9)
    );
  }
  if (dstCol !== 'queue') {
    const dstDesired = dstJobs.map(j => j.id);
    const dstIndex = new Map(dstDesired.map((id, i) => [id, i]));
    nextCols[dstCol].jobs = [...nextCols[dstCol].jobs].sort(
      (a, b) => (dstIndex.get(a.id) ?? 1e9) - (dstIndex.get(b.id) ?? 1e9)
    );
  }

  // Always keep queue sorted by your rule
  nextCols.queue.jobs = sortQueue(nextCols.queue.jobs);

  setColumns(nextCols);
  columnsRef.current = nextCols;

  // 6) Persist the shared manualState to backend **including placeholders**
  const manualState = {
    machine1: nextCols.machine1.jobs.map(j => j.id),
    machine2: nextCols.machine2.jobs.map(j => j.id),
    machine3: nextCols.machine3.jobs.map(j => j.id),
    machine4: nextCols.machine4.jobs.map(j => j.id),
    machine5: (nextCols.machine5?.jobs || []).map(j => j.id),
    placeholders: placeholdersRef.current
  };
  try {
    manualStateSaveInFlight.current = true;
    await axios.post(API_ROOT + '/manualState', manualState);
    extendManualStateGuard(MANUAL_STATE_GUARD_MS);
  } catch (err) {
    console.error('❌ manualState save failed (cross-col)', err);
  } finally {
    manualStateSaveInFlight.current = false;
  }
  if (SCHEDULER_MACHINE_KEYS.includes(dstCol)) {
    const head = movedJobs?.[0];
    if (head && !head.embroidery_start) {
      Promise.resolve().then(() => maybeSetStartTimeOnAssign(head));
    }
  }

  setManualReorder(true);
};

useEffect(() => {
  if (!isScheduler) return;
  setColumns(prev => {
    // sort by your due date rule
    const sorted = sortQueue(prev.queue.jobs);
    // avoid extra state updates if nothing changed
    if (sorted === prev.queue.jobs) return prev;
    return { ...prev, queue: { ...prev.queue, jobs: sorted } };
  });
}, [isScheduler, columns?.queue?.jobs]);

// === Section 9: Render via Section9.jsx ===

  if (stationHome && openPath === "/") {
    return <Navigate to={stationHome} replace />;
  }

  return (
    <>
      {/* ─── Status Bar ───────────────────────────────────────────────────────────── */}
      {!hideChrome && (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          height: '4px',
          width: '100%',
          backgroundColor: (isLoading || hasError) ? 'yellow' : 'green',
          zIndex: 1000
        }}
      />
      )}
      {isMachineFloor && (
        <FullscreenToggle
          isFullscreen={isFullscreen}
          onToggle={toggleFullscreen}
          style={
            path.includes("/job/")
              ? { left: 8, top: 56, right: "auto" }
              : { right: 8 }
          }
        />
      )}

      {/* ─── Nav Bar (hidden on embroidery machine floor pages) ─────────────── */}
      {!hideChrome && <nav
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: isCompactNav ? '2px 4px' : 8,
          backgroundColor: '#fafafa',
          borderBottom: '1px solid #ccc',
          minHeight: isCompactNav ? 28 : undefined,
          overflowX: isCompactNav ? 'auto' : undefined,
        }}
      >
        {[
         { to: "/Overview",          label: "Overview" },
         { to: "/",                  label: "Scheduler" },
         { to: "/order",            label: "Order Submission" },
         { to: "/customers",        label: "Customers" },
         { to: "/inventory",         label: "Inventory" },
         { to: "/inventory-ordered", label: "Inventory Ordered" },
         { to: "/digitizing",        label: "Digitizing" }, 
         { to: "/fur",               label: "Fur List" },
         { to: "/queue",             label: "Queue" },
         { to: "/cut",               label: "Cut List" },  
         { to: "/ship",              label: "Ship" },
         { to: "/material-log",      label: "Material Log" },
         { to: "/departments",       label: "Departments" },
         { to: "/kanban/queue",      label: "Kanban Queue" },
         { to: "/sales",             label: "Sales" },
         { to: "/sewing-priority",   label: "Sewing Priority" },
         { to: "/needlepoint",       label: "Needlepoint" },
         { to: "/photo-station",     label: "Social Media Camera App" },
         { to: "/headcover-studio",  label: "Headcover Studio" },
         // Hidden for now (routes still exist): Sewing Calendar, Embroidery Calendar,
         // Schedule Approvals, Conflicts, Scheduling Settings
        ].map(({ to, label }) => (
          <NavLink key={to} to={to} style={({ isActive }) => (
            isCompactNav
              ? {
                  display: 'inline-block',
                  padding: '0.15rem 0.55rem',
                  textAlign: 'center',
                  verticalAlign: 'middle',
                  lineHeight: 1.15,
                  whiteSpace: 'nowrap',
                  fontSize: 12,
                  textDecoration: 'none',
                  color: '#333',
                  fontWeight: isActive ? '600' : '400',
                  borderBottom: isActive ? '2px solid #333' : '2px solid transparent',
                  boxSizing: 'border-box',
                  flexShrink: 0,
                }
              : {
                  display: 'inline-block',
                  padding: '0.5rem 1rem',
                  maxWidth: '10.5rem',
                  textAlign: 'center',
                  verticalAlign: 'middle',
                  lineHeight: 1.2,
                  whiteSpace: 'normal',
                  wordBreak: 'normal',
                  overflowWrap: 'normal',
                  textDecoration: 'none',
                  color: '#333',
                  fontWeight: isActive ? '600' : '400',
                  borderBottom: isActive ? '2px solid #333' : 'none',
                  boxSizing: 'border-box',
                }
          )}>
            {label}
          </NavLink>
        ))}


        {/* ← push this button as far right as possible */}
        <button
          onClick={() => {
            // redirect to backend logout endpoint
            clearLoginToken();
            const base = getLoginOrigin();
            window.location.href = `${base}/logout`;
          }}
          style={
            isCompactNav
              ? {
                  marginLeft: 'auto',
                  padding: '0.15rem 0.55rem',
                  border: '1px solid transparent',
                  background: 'transparent',
                  cursor: 'pointer',
                  color: '#333',
                  fontWeight: '400',
                  fontSize: 12,
                  lineHeight: 1.15,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }
              : {
                  marginLeft: 'auto',
                  padding: '0.5rem 1rem',
                  border: '1px solid transparent',
                  background: 'transparent',
                  cursor: 'pointer',
                  color: '#333',
                  fontWeight: '400',
                }
          }
        >
          Logout
        </button>
      </nav>}

      {!hideChrome && <ReorderBatchBanner />}

      {/* ─── Route Outlet ─────────────────────────────────────────────────────── */}
      <Routes>
        <Route
          path="/"
          element={
            <Section9
              columns={columns}
              setColumns={setColumns}
              handleSync={handleSync}
              handleAutoFill={handleAutoFill}
              syncStatus={syncStatus}
              showModal={showModal}
              setShowModal={setShowModal}
              onDragEnd={onDragEnd}
              getChain={getChain}
              toggleLink={toggleLink}
              editPlaceholder={editPlaceholder}
              removePlaceholder={removePlaceholder}
              ph={ph}
              setPh={setPh}
              submitPlaceholder={submitPlaceholder}
              LIGHT_YELLOW={LIGHT_YELLOW}
              DARK_YELLOW={DARK_YELLOW}
              LIGHT_GREY={LIGHT_GREY}
              DARK_GREY={DARK_GREY}
              LIGHT_PURPLE={LIGHT_PURPLE}
              DARK_PURPLE={DARK_PURPLE}
              LIGHT_ORANGE={LIGHT_ORANGE}
              DARK_ORANGE={DARK_ORANGE}
              LIGHT_BLUE={LIGHT_BLUE}
              DARK_BLUE={DARK_BLUE}
              BUBBLE_START={BUBBLE_START}
              BUBBLE_END={BUBBLE_END}
              BUBBLE_DELIV={BUBBLE_DELIV}
              toPreviewUrl={toPreviewUrl}
              openArtwork={openArtwork}  
            />
          }
        />
          <Route path="/overview" element={<Overview />} />
          <Route path="/needlepoint" element={<NeedlepointTab />} />
          <Route path="/submit" element={<Navigate to="/order" replace />} />
          <Route path="/sewing-priority" element={<SewingPriority />} />
          <Route path="/sewing-calendar" element={<SewingCalendar columns={columns} />} />
          <Route path="/sewing-calendar/tv" element={<SewingCalendar tv columns={columns} />} />
          <Route path="/embroidery-calendar" element={<EmbroideryCalendar />} />
          <Route path="/schedule-approvals" element={<ScheduleApprovals />} />
          <Route path="/schedule-conflicts" element={<ScheduleConflicts />} />
          <Route path="/scheduling-settings" element={<SchedulingSettings />} />
          <Route path="/machine-sensor-test" element={<MachineSensorTest />} />
          <Route path="/machine/:machineId/job/:orderId" element={<MachineJob columns={columns} />} />
          <Route path="/machine/:machineId" element={<MachineHome columns={columns} loading={isLoading} />} />
          <Route path="/production-orders" element={<SewingPriority />} />
          <Route path="/inventory" element={<Inventory />} />
          <Route path="/inventory-ordered" element={<InventoryOrdered />} />
          <Route path="/digitizing" element={<DigitizingList />} />
          <Route path="/cut" element={<CutList />} />
          <Route path="/ship" element={<Ship />} />
          <Route path="/shipments" element={<ShipmentsHistory />} />
          <Route path="/fur" element={<FurList />} />
          <Route path="/queue" element={<QueueTab />} />
          <Route path="/material-log" element={<MaterialLog />} />
          <Route path="/departments" element={<Departments />} />
          <Route path="/kanban/queue" element={<KanbanQueue />} />
          <Route path="/kanban/new" element={<KanbanWizard />} />
          <Route path="/kanban/preview/:kanbanId" element={<KanbanCardPreview />} />

          <Route path="/kanban/scan" element={<KanbanScan />} />
          <Route path="/kanban/open" element={<KanbanOpen />} />
          <Route path="/kanban/go" element={<KanbanGo />} />
          <Route path="/kanban/scan-public" element={<KanbanScanPublic />} />
          <Route path="/kanban/print/:id" element={<KanbanPrint />} />


          {/* 👇 New routes */}
          <Route path="/scan" element={<Scan />} />
          <Route path="/materials/:dept/:order" element={<Material />} />

          {/* 🔒 Hidden page — only reachable when Ship passes selected jobs via location.state */}
          <Route path="/box-select" element={<BoxSelectGuard />} />
          <Route path="/reorder" element={<ReorderPage />} />
          <Route path="/order-confirmation" element={<OrderConfirmationPage />} />
          <Route path="/order" element={<OrderSubmission />} />
          <Route path="/customers" element={<EditCustomer />} />
          <Route path="/quickbooks/login" element={<QuickBooksRedirect />} />
          <Route path="/shipment-complete" element={<ShipmentComplete />} />
          <Route path="/sales" element={<SalesPortal />} />
          <Route path="/photo-station" element={<PhotoStation />} />
          <Route path="/headcover-studio" element={<HeadcoverStudio />} />
          <Route path="/portal-admin" element={<PortalAdmin />} />
          <Route path="/turntable-bridge" element={<TurntableBridge />} />
        </Routes>
    </>
  );
}

// --- Copilot: Live update test ---
// This comment ensures a change for commit & push
