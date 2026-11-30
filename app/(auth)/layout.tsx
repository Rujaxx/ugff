import type { ReactNode } from "react";

/** Public screens: a calm column on a phone, a 400 px card on a wide screen. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex flex-1 items-start justify-center bg-page px-4 py-8 md:items-center md:bg-surface">
      <div className="w-full max-w-100 md:rounded-card md:border md:border-line md:bg-page md:p-8">
        {children}
      </div>
    </main>
  );
}
