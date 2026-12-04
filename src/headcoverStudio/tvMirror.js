/* The whole Studio screen on the TV. Not a video: the tablet sends the Studio's screen itself (its layout, text and
   buttons as HTML, plus each picture once), and the TV lays it out again at its own size and shape, so the text is
   razor sharp, the designs are full quality, and it fills a widescreen TV. Changes go out within a fraction of a
   second; pictures are sent once and reused, so swiping between designs is instant. */
import axios from "axios";

const idOf = (o) => {
  if (!o.__tvId) o.__tvId = Math.random().toString(36).slice(2, 12);
  return o.__tvId;
};
const strKey = (s) => {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(s.length / 4000));   // long data addresses: sample them
  for (let i = 0; i < s.length; i += step) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `d${(h >>> 0).toString(36)}${s.length.toString(36)}`;
};

export function startTvMirror({ root, code, apiRoot, onState }) {
  const sent = new Map();          // asset key -> Promise of its address on the server (sent once)
  const blobKeys = new Map();      // blob: address -> key
  let stopped = false, timer = null, busy = false, again = false, lastHtml = "", lastPointer = null;
  const assetUrl = (key) => `${apiRoot}/studio-tv/${code}/frame/${key}`;
  const upload = (key, getBlob) => {
    if (sent.has(key)) return sent.get(key);
    const p = (async () => {
      const blob = await getBlob();
      if (!blob) return null;
      const fd = new FormData();
      fd.append("image", blob, "a");
      await axios.post(`${apiRoot}/studio-tv/${code}/frame/${key}`, fd, { withCredentials: true, timeout: 60000 });
      return assetUrl(key);
    })().catch(() => { sent.delete(key); return null; });
    sent.set(key, p);
    return p;
  };
  const canvasAsset = (cv) => {
    const key = `c${idOf(cv)}${cv.width.toString(36)}x${cv.height.toString(36)}`;
    return upload(key, () => new Promise((res) => {
      try { cv.toBlob(res, cv.width * cv.height > 40000 ? "image/jpeg" : "image/png", 0.9); } catch { res(null); }
    }));
  };
  const urlAsset = (u) => {
    if (u.startsWith("data:")) return upload(strKey(u), () => fetch(u).then((r) => r.blob()));
    if (!blobKeys.has(u)) blobKeys.set(u, `b${Math.random().toString(36).slice(2, 12)}`);
    return upload(blobKeys.get(u), () => fetch(u).then((r) => r.blob()));
  };

  const snapshot = async () => {
    const clone = root.cloneNode(true);
    // what's typed and picked: the copy doesn't carry the live values on its own
    const liveF = root.querySelectorAll("input,select,textarea"), copyF = clone.querySelectorAll("input,select,textarea");
    liveF.forEach((el, i) => {
      const c = copyF[i];
      if (!c) return;
      if (el.type === "checkbox" || el.type === "radio") { if (el.checked) c.setAttribute("checked", ""); else c.removeAttribute("checked"); }
      else if (el.tagName === "SELECT") [...c.options].forEach((o, j) => { if (j === el.selectedIndex) o.setAttribute("selected", ""); else o.removeAttribute("selected"); });
      else if (el.type === "password" || el.type === "file") c.removeAttribute("value");
      else if (el.tagName === "TEXTAREA") c.textContent = el.value;
      else c.setAttribute("value", el.value);
    });
    // where each scrolling panel is scrolled to
    const liveAll = root.querySelectorAll("*"), copyAll = clone.querySelectorAll("*");
    for (let i = 0; i < liveAll.length; i++) {
      const el = liveAll[i];
      if (el.scrollTop > 0 || el.scrollLeft > 0) { copyAll[i].setAttribute("data-tvsy", el.scrollTop); copyAll[i].setAttribute("data-tvsx", el.scrollLeft); }
    }
    const jobs = [];
    // drawings (the designs, previews) become pictures, sent once each
    const liveC = root.querySelectorAll("canvas"), copyC = clone.querySelectorAll("canvas");
    liveC.forEach((cv, i) => {
      const c = copyC[i];
      if (!c) return;
      const w = cv.offsetWidth, h = cv.offsetHeight;
      const img = document.createElement("img");
      img.className = cv.className;
      img.setAttribute("style", (cv.getAttribute("style") || "") + `;width:${w}px;height:${h}px;object-fit:fill;`);
      c.replaceWith(img);
      if (!w || !h || !cv.width || !cv.height) return;
      jobs.push(canvasAsset(cv).then((u) => { if (u) img.setAttribute("src", u); }));
    });
    // pictures only this tablet can see (in-memory ones) are sent once too
    clone.querySelectorAll("img").forEach((img) => {
      const s = img.getAttribute("src") || "";
      if (s.startsWith("blob:") || s.startsWith("data:")) { img.removeAttribute("src"); jobs.push(urlAsset(s).then((u) => { if (u) img.setAttribute("src", u); })); }
      img.removeAttribute("srcset");
    });
    clone.querySelectorAll("[style*='url(']").forEach((el) => {
      const st = el.getAttribute("style");
      const found = [...st.matchAll(/url\((["']?)((?:blob|data):[^"')]+)\1\)/g)];
      if (!found.length) return;
      jobs.push(Promise.all(found.map((m) => urlAsset(m[2]).then((u) => [m[0], u]))).then((pairs) => {
        let s = el.getAttribute("style");
        pairs.forEach(([a, u]) => { s = s.split(a).join(u ? `url("${u}")` : "none"); });
        el.setAttribute("style", s);
      }));
    });
    // not for the TV: the TV menu itself, scripts, and the Needlepoint Studio's own window
    clone.querySelectorAll(".tvmenu,script,noscript").forEach((el) => el.remove());
    clone.querySelectorAll("iframe").forEach((f, i) => {
      const live = root.querySelectorAll("iframe")[i];
      const ph = document.createElement("div");
      ph.setAttribute("style", `width:${live ? live.offsetWidth : 0}px;height:${live ? live.offsetHeight : 0}px;flex:1;background:#0b0b0c;display:flex;align-items:center;justify-content:center;color:#777;font:600 22px Inter,Arial,sans-serif`);
      ph.textContent = "Needlepoint Studio";
      f.replaceWith(ph);
    });
    await Promise.all(jobs);
    return clone.outerHTML;
  };

  const send = async () => {
    if (stopped) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      const html = await snapshot();
      const pointer = lastPointer;
      if (html !== lastHtml || pointer !== (send.lastPointerSent || null)) {
        await axios.post(`${apiRoot}/studio-tv/${code}/dom`, {
          html, w: window.innerWidth, h: window.innerHeight,
          bodyClass: document.body.className, htmlClass: document.documentElement.className, pointer,
        }, { withCredentials: true, timeout: 30000 });
        lastHtml = html; send.lastPointerSent = pointer;
        onState && onState("ok");
      }
    } catch { onState && onState("failed"); }
    finally {
      busy = false;
      if (again && !stopped) { again = false; schedule(0); }
    }
  };
  const schedule = (ms = 90) => { if (stopped) return; clearTimeout(timer); timer = setTimeout(send, ms); };

  const mo = new MutationObserver(() => schedule());
  mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  const onAny = () => schedule();
  const onPointer = (e) => { lastPointer = { x: Math.round(e.clientX), y: Math.round(e.clientY), t: Date.now() }; schedule(0); };
  root.addEventListener("scroll", onAny, true);
  root.addEventListener("input", onAny, true);
  root.addEventListener("change", onAny, true);
  root.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("resize", onAny);
  const tick = setInterval(() => schedule(0), 2500);   // catches anything the watchers miss
  schedule(0);
  return () => {
    stopped = true; clearTimeout(timer); clearInterval(tick); mo.disconnect();
    root.removeEventListener("scroll", onAny, true); root.removeEventListener("input", onAny, true);
    root.removeEventListener("change", onAny, true); root.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("resize", onAny);
  };
}
