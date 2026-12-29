import React from "react";

/* The line of saves under the Studio's top bar: a rectangle per save, first in line on the left. One club is drawn at a
   time, so this shows which one is going, what's behind it, and which ones need a hand.
   (A .jsx on purpose: the drawing-code version is made from this folder's .js files, and this doesn't draw designs.) */

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * The rectangles, in the order they go.
 * @param {object[]} line    saves made on this page: { id, token, club, no, n, at, prep, drawing, drawn, total, queued, mail, doneAt, note }
 * @param {object[]} outbox  saves not up yet (kept in the browser): { id, token, club, no, n, at, status }
 * @param {object[]} pics    portal pictures not up yet: { saveId, token, club, at, n }
 * @param {boolean} offline  no connection
 */
export function saveRows(line, outbox, pics, offline) {
  const rows = line.map((x) => ({ ...x, left: 0 }));
  const row = (find, make) => { let r = rows.find(find); if (!r) { r = { left: 0, drawing: "done", ...make }; rows.push(r); } return r; };
  // left from before a refresh, or sent by another Studio tab: these have no line entry of their own
  outbox.forEach((j) => { row((r) => r.id === j.id, { id: j.id, token: j.token, club: j.club, no: j.no, n: j.n, at: j.at }).job = j; });
  pics.forEach((p) => { row((r) => (p.saveId ? r.id === p.saveId : r.token === p.token), { id: p.saveId || `pics-${p.token}`, token: p.token, club: p.club, at: p.at }).left += p.n; });
  rows.sort((a, b) => a.at - b.at);
  let saving = false, sending = false;
  rows.forEach((r) => {
    const s = r.job && r.job.status, set = (state, text, pct) => Object.assign(r, { state, text, pct: pct == null ? null : Math.max(3, Math.min(99, Math.round(pct))) });
    const made = (r.drawn || 0) + Math.max(0, (r.queued || 0) - r.left), all = 2 * (r.total || 0);
    if (r.note) set("stuck", r.note);
    else if (s === "choose") set("stuck", "Tap to pick the folder");
    else if (s === "error") set("stuck", "Didn't save. Tap to try again");
    else if (offline && (r.job || r.left)) set("wait", "Waiting for internet");
    else if (r.prep) set("now", "Getting the pages ready");
    else if (r.job && !saving) { saving = true; set("now", "Saving the PDF"); }
    else if (r.job) set("wait", "Waiting to save");
    else if (r.drawing === "wait") set("wait", "Saved. Pictures are next");
    else if (r.drawing === "on") set("now", r.total ? `Drawing picture ${Math.min(r.total, (r.drawn || 0) + 1)} of ${r.total}` : "Checking what changed", all ? (made / all) * 100 : null);
    else if (r.left) { set(sending ? "wait" : "now", `Sending ${plural(r.left, "picture")}`, r.queued ? (made / Math.max(all, 1)) * 100 : null); sending = true; }
    else if (r.mail) set("now", "Sending the email");
    else set("done", r.mailed ? "Emailed" : "In their portal");
  });
  return rows;
}

export default function SaveLine({ rows, onFix, onNoEmail, onClear }) {
  if (!rows.length) return null;
  const busy = rows.some((r) => r.state !== "done");
  let place = 0;
  return (
    <div className="saveline" role="status" aria-label="Saves, in the order they go">
      <div className="sl-head"><b>Saves</b><span>{busy ? "Keep this tab open" : "All done"}</span></div>
      <ol>
        {rows.map((r) => {
          const fix = r.state === "stuck" && r.job, n = r.state === "done" ? "✓" : r.state === "stuck" ? "!" : ++place;
          return (
            <li key={r.id} className={`sl-box ${r.state}`}>
              <span className="sl-n">{n}</span>
              <div className="sl-body">
                <div className="sl-club" title={r.club}>{r.club || "Untitled"}{r.no ? <small>{r.no}</small> : null}</div>
                {fix ? <button type="button" className="sl-fix" onClick={() => onFix(r.job.id)}>{r.text}</button> : <div className="sl-text">{r.text}</div>}
              </div>
              {r.mail ? <button type="button" className="sl-mail" onClick={() => onNoEmail(r.id)} title={`Emails ${plural(r.mail, "person").replace("persons", "people")} when it's all in their portal`}>Don't email</button> : null}
              {r.note ? <button type="button" className="sl-x" onClick={() => onClear(r.id)} aria-label="Dismiss">✕</button> : null}
              {r.pct != null ? <span className="sl-bar" style={{ width: `${r.pct}%` }} /> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
