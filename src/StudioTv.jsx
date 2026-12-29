/* The Headcover Studio on a TV: open /headcover-studio/tv on the TV's browser (signed in once), enter the 4-digit code
   the Studio shows under TV, and the whole Studio screen appears here, following along as you work. Not a video:
   the Studio sends its screen itself (layout, text, buttons, and each picture once), and this page lays it out
   again at the TV's own size and shape, so it's sharp and fills the screen. */
import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import { API_ROOT } from "./apiRoot";
import { useTvAwake } from "./tvAwake";

const box = { position: "fixed", inset: 0, background: "#000", color: "#fff", fontFamily: "Inter, system-ui, sans-serif", overflow: "hidden" };

export default function StudioTv() {
  const qs = new URLSearchParams(window.location.search);
  const [code, setCode] = useState(() => {
    const q = (qs.get("c") || "").trim();
    if (/^\d{4}$/.test(q)) return q;
    try { return localStorage.getItem("hcs-tv-watch") || ""; } catch { return ""; }
  });
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState([]);   // up to two pictures, the newer fading in over the older
  const [meta, setMeta] = useState(null);
  const [full, setFull] = useState(!!document.fullscreenElement);
  const [lost, setLost] = useState(false);
  const last = useRef(0);
  useTvAwake(!!code);   // the TV must not fall asleep while it shows the Studio
  const [mode, setMode] = useState("frame");   // "dom": the whole Studio screen; "frame": one design picture
  const frames = [useRef(null), useRef(null)];
  const front = useRef(0);
  const [dot, setDot] = useState(null);         // where the tablet was just touched

  useEffect(() => { try { if (code) localStorage.setItem("hcs-tv-watch", code); } catch {} }, [code]);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // follow the Studio: the server answers the moment it shows a new design; pictures sent ahead are loaded early,
  // so a swipe on the tablet flips the TV at once
  const cache = useRef(new Map());
  useEffect(() => {
    if (!code) return undefined;
    let stop = false, fails = 0;
    const pic = (key) => {
      const src = `${API_ROOT}/studio-tv/${code}/frame/${key}`;
      let p = cache.current.get(key);
      if (!p) {
        p = new Promise((res) => { const img = new Image(); img.onload = () => res(src); img.onerror = () => { cache.current.delete(key); res(null); }; img.src = src; });
        cache.current.set(key, p);
        if (cache.current.size > 40) cache.current.delete(cache.current.keys().next().value);
      }
      return p;
    };
    // draw the Studio's screen into the hidden copy, wait for its pictures, then swap it in: no flicker
    const prep = async (f) => {
      if (f.__ready) return f.__ready;
      f.__ready = (async () => {
        const d = f.contentDocument;
        const head = [...document.querySelectorAll('link[rel="stylesheet"], style')].map((n) => n.outerHTML).join("");
        d.open();
        d.write(`<!doctype html><html><head><meta charset="utf-8"><base href="${window.location.origin}/">${head}<style>
          html,body{margin:0;padding:0;overflow:hidden;background:#fff}
          .hcs{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;min-height:0!important;z-index:1!important}
          .saveline{display:none!important}   /* other clubs' names stay off the TV */
          *{caret-color:transparent}</style></head><body></body></html>`);
        d.close();
        await Promise.race([
          Promise.all([...d.querySelectorAll('link[rel="stylesheet"]')].map((l) => new Promise((res) => { if (l.sheet) res(); else { l.onload = res; l.onerror = res; } }))),
          new Promise((res) => setTimeout(res, 4000)),
        ]);
      })();
      return f.__ready;
    };
    const drawDom = async (st) => {
      const back = frames[1 - front.current].current, shownF = frames[front.current].current;
      if (!back || !shownF) return;
      await prep(back);
      const vw = window.innerWidth, vh = window.innerHeight, W = Math.max(600, st.w || 1280), H = Math.round((W * vh) / vw), k = vw / W;
      Object.assign(back.style, { width: `${W}px`, height: `${H}px`, transform: `scale(${k})` });
      const d = back.contentDocument;
      d.documentElement.className = st.htmlClass || "";
      d.body.className = st.bodyClass || "";
      d.body.innerHTML = st.html;
      const scrollAll = () => d.querySelectorAll("[data-tvsy]").forEach((el) => { el.scrollTop = +el.getAttribute("data-tvsy"); el.scrollLeft = +el.getAttribute("data-tvsx"); });
      scrollAll();
      const imgs = [...d.images].filter((im) => !im.complete);
      if (imgs.length) await Promise.race([Promise.all(imgs.map((im) => new Promise((res) => { im.onload = res; im.onerror = res; }))), new Promise((res) => setTimeout(res, 1500))]);
      scrollAll();
      if (stop || last.current !== st.seq) return;
      back.style.visibility = "visible"; back.style.zIndex = "2";
      shownF.style.visibility = "hidden"; shownF.style.zIndex = "1";
      front.current = 1 - front.current;
      const p = st.pointer;
      if (p && Date.now() - p.t < 4000) setDot({ x: p.x * k, y: (p.y * k * H) / Math.max(1, st.h || H), t: p.t });
    };
    const loop = async () => {
      while (!stop) {
        try {
          const r = await axios.get(`${API_ROOT}/studio-tv/${code}/state`, { withCredentials: true, timeout: 30000, params: { since: last.current, wait: 20 } });
          fails = 0; setLost(false);
          const st = r.data || {};
          if (st.mode === "dom" && st.seq && st.seq !== last.current) {
            last.current = st.seq;
            setMode("dom");
            await drawDom(st);
            continue;
          }
          (st.near || []).forEach(pic);
          if (st.seq && st.seq !== last.current && st.key) {
            setMode("frame");
            last.current = st.seq;
            const src = await pic(st.key);
            if (!stop && src && last.current === st.seq) { setShown((p) => [...p.slice(-1), { src, key: st.seq }]); setMeta(st.meta || null); }
          }
        } catch {
          fails += 1; if (fails > 2) setLost(true);
          await new Promise((res) => setTimeout(res, 1000));
        }
      }
    };
    loop();
    return () => { stop = true; };
  }, [code]);

  const wide = !!(meta && meta.layout === "tv");   // the Studio sent a full TV screen: show it edge to edge
  // any press of the remote's OK button goes full screen (hides the browser's bar)
  useEffect(() => {
    const k = (e) => { if ((e.key === "Enter" || e.key === " ") && !document.fullscreenElement && code) { const el = document.documentElement; if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [code]);
  const goFull = () => { const el = document.documentElement; if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); };

  if (!code) {
    // a TV remote can't always reach an Enter key: four digits go straight in
    const add = (n) => { const v = (typed + n).slice(0, 4); setTyped(v); if (v.length === 4) setCode(v); };
    const pad = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
    return (
      <div style={{ ...box, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 28 }}>
        <img src="/brand/jr-logo-white.png" alt="JR & Co." style={{ height: 64, opacity: 0.9 }} onError={(e) => { e.currentTarget.style.display = "none"; }} />
        <div style={{ fontSize: 34, fontWeight: 600 }}>Enter the TV code from the Headcover Studio</div>
        <input inputMode="numeric" value={typed} onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 4); setTyped(v); if (v.length === 4) { e.target.blur(); setCode(v); } }}
          onKeyDown={(e) => { if (e.key === "Enter" && /^\d{4}$/.test(typed)) setCode(typed); }}
          style={{ width: 280, textAlign: "center", fontSize: 64, letterSpacing: 18, padding: "10px 0", borderRadius: 14, border: "2px solid #444", background: "#111", color: "#fff" }} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 96px)", gap: 12 }}>
          {pad.map((k, i) => k ? (
            <button key={i} autoFocus={k === "1"} onClick={() => (k === "⌫" ? setTyped((v) => v.slice(0, -1)) : add(k))}
              style={{ height: 72, fontSize: 30, borderRadius: 14, border: "1px solid #333", background: "#161616", color: "#fff", cursor: "pointer" }}>{k}</button>
          ) : <span key={i} />)}
        </div>
        <button disabled={!/^\d{4}$/.test(typed)} onClick={() => setCode(typed)}
          style={{ padding: "16px 48px", fontSize: 24, fontWeight: 700, borderRadius: 14, border: 0, background: /^\d{4}$/.test(typed) ? "#d4a64a" : "#333", color: "#111", cursor: "pointer" }}>Show the Studio</button>
      </div>
    );
  }

  return (
    <div style={box} onDoubleClick={goFull}>
      {[0, 1].map((i) => (
        <iframe key={i} ref={frames[i]} title="Headcover Studio" tabIndex={-1}
          style={{ position: "absolute", left: 0, top: 0, border: 0, transformOrigin: "0 0", pointerEvents: "none", background: "#fff",
            visibility: "hidden", display: mode === "dom" ? "block" : "none" }} />
      ))}
      {mode === "dom" && dot && <span key={dot.t} className="tvdot" style={{ position: "absolute", left: dot.x - 26, top: dot.y - 26, width: 52, height: 52, borderRadius: "50%",
        border: "4px solid rgba(212,166,74,.95)", background: "rgba(212,166,74,.25)", zIndex: 5, pointerEvents: "none", animation: "tvTap 1.1s ease-out forwards" }} />}
      <style>{"@keyframes tvTap{0%{transform:scale(.4);opacity:1}100%{transform:scale(1.6);opacity:0}}"}</style>
      {mode === "frame" && shown.map((s, i) => (
        <img key={s.key} src={s.src} alt=""
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", padding: wide ? 0 : "2vh 2vw 9vh", boxSizing: "border-box",
            opacity: i === shown.length - 1 ? 1 : 0, transition: "opacity .12s linear", animation: i === shown.length - 1 && shown.length > 1 ? "tvIn .12s linear" : "none" }} />
      ))}
      <style>{"@keyframes tvIn{from{opacity:0}to{opacity:1}}"}</style>
      {mode === "frame" && !shown.length && (
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, color: "#aaa" }}>
          <div style={{ fontSize: 34, color: "#fff", fontWeight: 600 }}>Waiting for the Headcover Studio</div>
          <div style={{ fontSize: 22 }}>In the Studio, tap TV and use code <b style={{ color: "#d4a64a", letterSpacing: 4 }}>{code}</b></div>
        </div>
      )}
      {mode === "frame" && meta && !wide && (
        <div style={{ position: "absolute", left: "2.5vw", right: "2.5vw", bottom: "2.5vh", display: "flex", alignItems: "baseline", gap: 18 }}>
          <div style={{ fontSize: "3.2vh", fontWeight: 700 }}>{meta.name}</div>
          {meta.product && <div style={{ fontSize: "2.4vh", color: "#bbb" }}>{meta.product}</div>}
          <div style={{ flex: 1 }} />
          {meta.club && <div style={{ fontSize: "2.2vh", color: "#999" }}>{meta.club}</div>}
          {meta.total > 1 && <div style={{ fontSize: "2.2vh", color: "#777" }}>{meta.n} of {meta.total}</div>}
        </div>
      )}
      {lost && <div style={{ position: "absolute", top: 16, right: 20, fontSize: 16, color: "#e0a050" }}>Reconnecting…</div>}
      {!full && document.documentElement.requestFullscreen && (
        <button autoFocus onClick={goFull}
          style={{ position: "absolute", zIndex: 20, top: 18, left: "50%", transform: "translateX(-50%)", padding: "12px 28px", fontSize: 20, fontWeight: 700, borderRadius: 12, border: 0, background: "rgba(212,166,74,.92)", color: "#111", cursor: "pointer" }}>
          Full screen
        </button>
      )}
      <button onClick={() => { try { localStorage.removeItem("hcs-tv-watch"); } catch {} setCode(""); setTyped(""); setShown([]); setMeta(null); last.current = 0; }}
        style={{ position: "absolute", bottom: 4, right: 8, padding: "2px 8px", fontSize: 11, borderRadius: 6, border: 0, background: "transparent", color: "#333", cursor: "pointer" }}>
        TV {code}
      </button>
    </div>
  );
}
