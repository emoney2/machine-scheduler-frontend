// src/ShipmentComplete.jsx
import React, { useEffect } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { postShipQboClientLog } from "./shipQboClientLog";
import { getBackendOrigin } from "./apiRoot";
import {
  buildCreatedInvoiceOpenHref,
  resolveShipmentInvoiceUrl,
} from "./qboInvoiceOpenUrl";

export default function ShipmentComplete() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { state } = location;
  const qi = (searchParams.get("qi") || "").trim();
  const qr = (searchParams.get("qr") || "").trim();
  const qeParam = (searchParams.get("qe") || "").trim().toLowerCase();
  const invoiceUrl =
    buildCreatedInvoiceOpenHref(
      qi || String(state?.qbo_invoice_id || "").trim(),
      getBackendOrigin()
    ) || resolveShipmentInvoiceUrl({ qi, qr, qeParam, state });

  useEffect(() => {
    postShipQboClientLog([
      {
        message: "shipment_complete_mount",
        invoiceUrl,
      },
    ]);
  }, [invoiceUrl, location.key]);

  function mergedShipmentFlags(navState) {
    let shippedOk = navState?.shippedOk ?? false;
    let slipsPrinted = navState?.slipsPrinted ?? false;
    let labelsPrinted = navState?.labelsPrinted ?? false;
    try {
      const raw = sessionStorage.getItem("jrco_lastShipmentCompleteSummary");
      if (!raw) return { shippedOk, slipsPrinted, labelsPrinted };
      const p = JSON.parse(raw);
      if (!p || typeof p !== "object") return { shippedOk, slipsPrinted, labelsPrinted };
      if (typeof p.shippedOk === "boolean") shippedOk = shippedOk || p.shippedOk;
      if (typeof p.slipsPrinted === "boolean") slipsPrinted = slipsPrinted || p.slipsPrinted;
      if (typeof p.labelsPrinted === "boolean") labelsPrinted = labelsPrinted || p.labelsPrinted;
    } catch {
      /* ignore */
    }
    return { shippedOk, slipsPrinted, labelsPrinted };
  }

  const { shippedOk, slipsPrinted, labelsPrinted } = mergedShipmentFlags(state);

  // Invoice Early: nothing shipped, so show what actually happened.
  let earlyInfo = {
    on: Boolean(state?.invoiceEarly),
    label: state?.invoiceEarlyLabel || "",
    amt: state?.shippingLineAmt ?? null,
  };
  if (!state) {
    try {
      const p = JSON.parse(sessionStorage.getItem("jrco_lastShipmentCompleteSummary") || "{}");
      earlyInfo = {
        on: Boolean(p.invoiceEarly),
        label: p.invoiceEarlyLabel || "",
        amt: p.shippingLineAmt ?? null,
      };
    } catch {
      /* ignore */
    }
  }

  const handleOpenInvoice = () => {
    postShipQboClientLog([
      {
        message: "open_invoice_click",
        invoiceUrl,
      },
    ]);
    window.open(invoiceUrl, "_blank", "noopener,noreferrer");
  };

  const renderStatus = (ok, label) => (
    <li style={{ marginBottom: "0.75rem", fontSize: "1.1rem" }}>
      <span aria-hidden="true">{ok ? "\u2705" : "\u274C"}</span> {label}
    </li>
  );

  const canOpenInvoice = !!invoiceUrl;
  const openBtnStyle = {
    margin: "0.5rem",
    padding: "0.75rem 1.5rem",
    fontSize: "1rem",
    display: "inline-block",
    textDecoration: "none",
    borderRadius: 4,
    color: "#fff",
    backgroundColor: canOpenInvoice ? "#0d6efd" : "#6c757d",
    border: "1px solid transparent",
    cursor: canOpenInvoice ? "pointer" : "not-allowed",
    opacity: canOpenInvoice ? 1 : 0.55,
    pointerEvents: canOpenInvoice ? "auto" : "none",
  };

  return (
    <div
      style={{
        padding: "2rem",
        maxWidth: "500px",
        margin: "0 auto",
        fontFamily: "sans-serif",
      }}
    >
      <h2 style={{ textAlign: "center", marginBottom: "1.5rem" }}>
        {earlyInfo.on ? "Invoiced Early" : "Shipment Summary"}
      </h2>

      {earlyInfo.on ? (
        <ul style={{ listStyle: "none", padding: 0, lineHeight: 1.6 }}>
          {renderStatus(true, `Invoice Created${earlyInfo.label ? ` ${earlyInfo.label}` : ""}`)}
          {earlyInfo.amt != null && (
            <li style={{ marginBottom: "0.75rem", fontSize: "1.1rem" }}>
              Shipping on invoice: ${Number(earlyInfo.amt).toFixed(2)}
            </li>
          )}
          <li style={{ marginBottom: "0.75rem", fontSize: "0.95rem", color: "#555" }}>
            No UPS label bought and nothing marked shipped. When it&apos;s ready, ship it with the
            UPS ship-only button.
          </li>
        </ul>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, lineHeight: 1.6 }}>
          {renderStatus(shippedOk, "Order Marked Shipped")}
          {renderStatus(slipsPrinted, "Packing Slips Generated")}
          {renderStatus(shippedOk, "Invoice Created")}
        </ul>
      )}

      <div style={{ marginTop: "2rem", textAlign: "center" }}>
        {canOpenInvoice ? (
          <a
            href={invoiceUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              handleOpenInvoice();
            }}
            style={openBtnStyle}
          >
            Open Invoice
          </a>
        ) : (
          <button type="button" disabled style={openBtnStyle}>
            Open Invoice
          </button>
        )}
      </div>

      <div style={{ textAlign: "center", marginTop: "2rem" }}>
        <button
          type="button"
          onClick={() => navigate("/")}
          style={{
            color: "#666",
            background: "none",
            border: "none",
            cursor: "pointer",
            fontSize: "0.9rem",
          }}
        >
          {"\u2190"} Back to Shipping
        </button>
      </div>
    </div>
  );
}
