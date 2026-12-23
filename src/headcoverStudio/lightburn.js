/* LightBurn files (.lbrn2) for the Circle Patch, with the shop's settings inside: JIG draws the six circles in the wood,
   ENGRAVE burns the six logos. Both use the same place on the bed, so LightBurn's Start From must be Absolute Coords.
   JR Scan on the laser computer opens them by name (LASER-<order>-JIG, LASER-<order>-ENGRAVE).
   LightBurn keeps mm and mm/s, and on the shop's laser y runs down the bed, so the drawing is turned over here. */
import { SHEET } from "./dxf";

const MM = 25.4, BED = { x: 500, y: 120 };   // the sheet's top left corner on the bed, mm
export const LASER = { power: 11.5, speed: 127, interval: 0.09906 };   // 127 mm/s = 5 in/s

const f = (v) => String(Number(v.toFixed(5)));
const project = (setting, shapes) => `<?xml version="1.0" encoding="UTF-8"?>
<LightBurnProject AppVersion="2.0.04" DeviceName="OmTechLaser" FormatVersion="1" MaterialHeight="0" MirrorX="False" MirrorY="True">
${setting}${shapes.join("")}    <Notes ShowOnLoad="0" Notes=""/>
</LightBurnProject>
`;
const layer = (type, index, name, more = "") => `    <CutSetting type="${type}">
        <index Value="${index}"/>
        <name Value="${name}"/>
        <minPower Value="${LASER.power}"/>
        <maxPower Value="${LASER.power}"/>
        <maxPower2 Value="20"/>
        <speed Value="${LASER.speed}"/>
${more}        <priority Value="0"/>
    </CutSetting>
`;
const path = (index, id, verts, prims) => `    <Shape Type="Path" CutIndex="${index}" VertID="${id}" PrimID="${id}">
        <XForm>1 0 0 1 0 0</XForm>
        <VertList>${verts}</VertList>
        <PrimList>${prims}</PrimList>
    </Shape>
`;
function circle(x, y, r) {   // four curves
  const k = 0.5522847498 * r;
  return [[x + r, y, 0, k], [x, y + r, -k, 0], [x - r, y, 0, -k], [x, y - r, k, 0]]
    .map(([a, b, dx, dy]) => `V${f(a)} ${f(b)}c0x${f(a + dx)}c0y${f(b + dy)}c1x${f(a - dx)}c1y${f(b - dy)}`).join("");
}

/** @param {Array} ink  outlines from outlines(): inches, y up, 0,0 mid-patch   @param {number} top  the top patch's width, inches */
export function patchLightBurn(ink, top) {
  const jig = [], engrave = [], pitch = top + SHEET.gap;
  for (let i = 0; i < SHEET.n; i++) {
    const x = BED.x + (top / 2 + (i % SHEET.across) * pitch) * MM, y = BED.y + (top / 2 + Math.floor(i / SHEET.across) * pitch) * MM;
    jig.push(path(2, i, circle(x, y, (top / 2) * MM), "B0 1B1 2B2 3B3 0"));
    ink.forEach((l) => engrave.push(path(0, engrave.length, l.map(([a, b]) => `V${f(x + a * MM)} ${f(y - b * MM)}c0x1c1x1`).join(""), "LineClosed")));
  }
  return {
    jig: project(layer("Cut", 2, "JIG CIRCLES"), jig),
    engrave: project(layer("Scan", 0, "ENGRAVE", `        <interval Value="${LASER.interval}"/>\n`), engrave),
  };
}
