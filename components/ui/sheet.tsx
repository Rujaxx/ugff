"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * A modal panel for a short form or result: a bottom sheet on a phone, a centred card on a wide
 * screen. Escape and the backdrop-free cancel button close it through `onClose`.
 */
export function Sheet({
  open,
  title,
  onClose,
  busy,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-0 mt-auto max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-sheet bg-page p-5 text-ink backdrop:bg-black/40 md:m-auto md:max-w-md md:rounded-card"
    >
      <h2 id={titleId} className="font-serif text-title">
        {title}
      </h2>
      <div className="mt-3">{open ? children : null}</div>
    </dialog>
  );
}
