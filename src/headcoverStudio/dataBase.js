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

export function studioDataBase() {
  if (!baseP) {
    baseP = axios
      .get(`${API_ROOT}/headcover-studio/data-key`, { withCredentials: true })
      .then((r) => String((r.data && r.data.base) || "").replace(/\/$/, ""))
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
