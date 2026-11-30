import type { Locale, Messages } from "@/lib/i18n";

// Makes t("common.nav.home") a compile-time checked key.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}
