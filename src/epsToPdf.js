/* EPS logos: turned into a PDF right in the browser (Ghostscript), so they go through the same path as PDF and
   Illustrator logos. Ghostscript is big (about 16 MB), so it's only fetched the first time an EPS is opened, then the
   browser keeps it. */
const GS_VER = "0.0.2";
const GS_BASE = `https://cdn.jsdelivr.net/npm/@jspawn/ghostscript-wasm@${GS_VER}/`;

let gsModule = null;   // the loaded Ghostscript factory, shared by every conversion

async function loadGs() {
  if (!gsModule) {
    gsModule = import(/* webpackIgnore: true */ `${GS_BASE}gs.mjs`)
      .then((m) => m.default || m)
      .catch((e) => { gsModule = null; throw e; });
  }
  return gsModule;
}

/* Is this blob PostScript / EPS (and not an Illustrator file that already carries a PDF)? */
export async function isEpsBlob(blob) {
  if (!blob) return false;
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  if (head[0] === 0xc5 && head[1] === 0xd0 && head[2] === 0xd3 && head[3] === 0xc6) return true;   // EPS with a preview header
  const txt = String.fromCharCode(...head);
  if (txt.includes("%PDF-")) return false;   // a PDF, or an Illustrator file saved PDF compatible: the server reads it
  return txt.startsWith("%!PS") || /\.eps$/i.test(blob.name || "");
}

/* EPS (or PostScript) → PDF, cropped to the artwork's bounding box. */
export async function epsToPdf(blob) {
  let Module;
  try { Module = await loadGs(); } catch (e) { throw new Error("Couldn't load the EPS reader. Check the internet connection and try again."); }
  const errs = [];
  const gs = await Module({
    noInitialRun: true,
    locateFile: (p) => GS_BASE + p,
    print: () => {},
    printErr: (s) => errs.push(s),
  });
  gs.FS.writeFile("/in.eps", new Uint8Array(await blob.arrayBuffer()));
  let rc;
  try {
    rc = gs.callMain(["-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-dEPSCrop", "-sDEVICE=pdfwrite", "-o", "/out.pdf", "/in.eps"]);
  } catch (e) {   // Emscripten can end the run by throwing its exit status
    rc = e && typeof e.status === "number" ? e.status : -1;
    if (rc !== 0) errs.push(String((e && e.message) || e));
  }
  let out = null;
  try { out = gs.FS.readFile("/out.pdf"); } catch (e) { out = null; }
  if (rc !== 0 || !out || out.length < 100) {
    if (errs.length) console.warn("[epsToPdf]", errs.join("\n"));
    throw new Error(/\.ai$/i.test(blob.name || "")
      ? "That Illustrator file was saved without PDF compatibility, so it can't be read. Save it again with Create PDF Compatible File ticked, or save it as a PDF."
      : "That EPS file couldn't be read. Try saving it as a PDF.");
  }
  const name = (blob.name || "logo.eps").replace(/\.(eps|epsf|ps|ai)$/i, "") + ".pdf";
  return new File([out], name, { type: "application/pdf" });
}

/* Any logo file → a picture the browser can use: EPS is made into a PDF here, then PDF / Illustrator files are read on
   the server (clear background, cut down to the artwork). Ordinary pictures come back as they are. */
export async function logoAsPicture(blob, apiRoot, axios) {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer()), txt = String.fromCharCode(...head);
  const binEps = head[0] === 0xc5 && head[1] === 0xd0 && head[2] === 0xd3 && head[3] === 0xc6;
  const named = /\.(pdf|ai|eps|epsf)$/i.test(blob.name || "");
  if (!named && !txt.startsWith("%PDF") && !txt.startsWith("%!PS") && !binEps) return blob;   // an ordinary picture
  const pdf = (await isEpsBlob(blob)) ? await epsToPdf(blob) : blob;
  const fd = new FormData(); fd.append("file", pdf, pdf.name || "logo.pdf"); fd.append("logo", "1");
  try {
    const r = await axios.post(`${apiRoot}/headcover-studio/pdf-pages`, fd, { withCredentials: true, timeout: 120000 });
    const pg = (r.data.pages || [])[0]; if (!pg) throw new Error("That file has no pages.");
    const png = await (await fetch(pg.png)).blob();
    return new File([png], (blob.name || "logo").replace(/\.(pdf|ai|eps|epsf)$/i, "") + ".png", { type: "image/png" });
  } catch (e) { throw new Error((e.response && e.response.data && e.response.data.error) || e.message || "That file couldn't be read."); }
}
