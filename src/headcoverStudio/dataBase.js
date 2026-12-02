import axios from "axios";
import { API_ROOT } from "../apiRoot";

/**
 * Where the Studio's data (patterns, proofs, swatches, fonts) loads from.
 *
 * Those files are private: they live on the backend and are only served behind a key that you get
 * by being logged in. The key stays the same all week, so the browser (and the Fire tablet) keeps
 * its cached copies.
 */
let baseP = null;
let dataVer = "";

/** The version the portal pictures are drawn with: the Studio's data and its drawing code. A change to either
    makes every sent design's pictures out of date, and the Studio redraws them. */
export function picturesVersion() {
  return `${dataVer || "x"}.${process.env.REACT_APP_ENGINE_VER || "dev"}`;
}

export function studioDataBase() {
  if (!baseP) {
    baseP = axios
      .get(`${API_ROOT}/headcover-studio/data-key`, { withCredentials: true })
      .then((r) => { dataVer = String((r.data && r.data.ver) || ""); return String((r.data && r.data.base) || "").replace(/\/$/, ""); })
      .then((b) => {
        if (!b) throw new Error("The Studio's design files couldn't be opened.");
        return b;
      })
      .catch((e) => {
        baseP = null;
        throw e;
      });
  }
  return baseP;
}
