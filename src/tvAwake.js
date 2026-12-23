/* Keeps the TV on while it shows the Studio: asks the browser to keep the screen awake, and asks again whenever the
   TV drops the request (checked every few seconds, on coming back to the page, and on any press of the remote). */
import { useEffect } from "react";

export function useTvAwake(on) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return undefined;
    let stop = false, lock = null, asking = false;
    const ask = async () => {
      if (stop || asking || (lock && !lock.released) || document.visibilityState !== "visible") return;
      asking = true;
      try {
        const l = await navigator.wakeLock.request("screen");
        if (stop) l.release().catch(() => {}); else lock = l;
      } catch {} finally { asking = false; }
    };
    ask();
    const t = setInterval(ask, 5000);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("keydown", ask);
    window.addEventListener("click", ask);
    return () => {
      stop = true; clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("keydown", ask);
      window.removeEventListener("click", ask);
      if (lock) lock.release().catch(() => {});
    };
  }, [on]);
}
