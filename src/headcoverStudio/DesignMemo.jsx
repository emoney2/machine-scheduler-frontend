import React, { useState } from "react";

/* A note to yourself on one design: something the customer asked for that can't be done in the Studio. It stays with
   the session, never goes to the customer, and every save emails the new ones as a reminder. */
export default function DesignMemo({ text, onChange }) {
  const [open, setOpen] = useState(false);
  if (!open && !text) return <button className="memo-add" onClick={() => setOpen(true)}>📝 Note for later</button>;
  return (
    <div className="memo">
      <div className="memo-top"><b>📝 Note for later</b>
        <button onClick={() => { onChange(""); setOpen(false); }}>{text ? "Done, clear it" : "Close"}</button></div>
      <textarea rows={3} autoFocus={open} maxLength={2000} value={text || ""} onChange={(e) => onChange(e.target.value)}
        placeholder="What they asked for that you can't do here" />
      <div className="small">Only you see this. Saving the session emails it to you.</div>
    </div>
  );
}
