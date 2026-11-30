"use client";

import { useTranslations } from "next-intl";
import { buttonClass, StatePanel } from "@/components/ui/state-panel";

/** S28: a server or rendering error, with Retry and a reference to quote. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("common");
  return (
    <StatePanel
      title={t("system.error.title")}
      body={t("system.error.body")}
      action={
        <button type="button" onClick={reset} className={buttonClass}>
          {t("actions.retry")}
        </button>
      }
      note={error.digest ? t("system.error.requestId", { requestId: error.digest }) : undefined}
    />
  );
}
