"use client";

import { Download, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { ReceiptSlip, type SlipData, type SlipLabels } from "@/components/payments/receipt-slip";
import { buttonClass } from "@/components/ui/state-panel";
import { receiptFileName, saveReceipt, slipToJpeg } from "@/lib/receipt-image";

/** "Download receipt (JPG)": the slip is built off-screen and only turned into an image on tap. */
export function ReceiptDownload({
  data,
  en,
  hi,
  labels,
}: {
  data: SlipData;
  en: SlipLabels;
  hi: SlipLabels;
  labels: { download: string; preparing: string; saved: string; error: string };
}) {
  const slip = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function download() {
    if (!slip.current || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const blob = await slipToJpeg(slip.current);
      const result = await saveReceipt(blob, receiptFileName(data.receiptNo));
      if (result !== "cancelled") setMessage({ kind: "ok", text: labels.saved });
    } catch {
      setMessage({ kind: "error", text: labels.error });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className={`${buttonClass} w-full gap-2 disabled:opacity-60`}
      >
        {busy ? (
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
        ) : (
          <Download size={18} aria-hidden="true" />
        )}
        {busy ? labels.preparing : labels.download}
      </button>
      {message ? (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={`text-meta ${message.kind === "error" ? "text-bad" : "text-ok"}`}
        >
          {message.text}
        </p>
      ) : null}
      {/* Off-screen, not display:none: the browser must lay it out to draw it. */}
      <div aria-hidden="true" className="pointer-events-none fixed top-0 -left-[10000px]">
        <div ref={slip}>
          <ReceiptSlip data={data} en={en} hi={hi} />
        </div>
      </div>
    </div>
  );
}
