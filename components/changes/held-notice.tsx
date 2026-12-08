"use client";

import { useEffect, useState } from "react";

/**
 * A Vice Chairman's change is answered with 202 and kept for the Chairman. Every screen that
 * saves treats that as done, so say here, once for all of them, that it is waiting.
 */
export function HeldNotice({ message }: { message: string }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const original = window.fetch;
    let timer: ReturnType<typeof setTimeout> | undefined;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (response.status === 202) {
        setShown(true);
        clearTimeout(timer);
        timer = setTimeout(() => setShown(false), 8000);
      }
      return response;
    };
    return () => {
      window.fetch = original;
      clearTimeout(timer);
    };
  }, []);

  if (!shown) return null;
  return (
    <div
      role="status"
      data-testid="held-notice"
      className="fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-card border border-line bg-surface p-3 text-body shadow-lg md:bottom-6"
    >
      {message}
    </div>
  );
}
