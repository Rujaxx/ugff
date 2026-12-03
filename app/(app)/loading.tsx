import { getTranslations } from "next-intl/server";

/** Shown while a signed-in screen loads: calm grey blocks, announced once to screen readers. */
export default async function Loading() {
  const t = await getTranslations("common");
  return (
    <div role="status" aria-busy="true" className="mx-auto max-w-2xl space-y-3">
      <span className="sr-only">{t("loading")}</span>
      <div className="h-8 w-1/3 animate-pulse rounded-card bg-surface-2" />
      <div className="h-24 animate-pulse rounded-card bg-surface" />
      <div className="h-24 animate-pulse rounded-card bg-surface" />
      <div className="h-24 animate-pulse rounded-card bg-surface" />
    </div>
  );
}
