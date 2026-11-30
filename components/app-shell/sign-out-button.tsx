"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Ends the session on the server, then goes to the login page. */
export function SignOutButton({ label }: { label: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function signOut() {
    if (pending) return;
    setPending(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <button
      type="button"
      onClick={signOut}
      disabled={pending}
      className="min-h-12 w-full rounded-card border border-line bg-page px-4 text-body text-accent"
    >
      {label}
    </button>
  );
}
