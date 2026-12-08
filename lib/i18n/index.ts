/**
 * i18n basics that do not depend on Next or React, so tests and scripts can use them.
 * Messages live at `messages/<locale>/<module>.json`; adding a module means adding the file in
 * both languages and listing its name in MODULES.
 */
export const LOCALES = ["en", "hi"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Every message module. Each one exists in every locale (a parity test enforces it). */
export const MODULES = [
  "common",
  "auth",
  "errors",
  "settings",
  "members",
  "notifications",
  "payments",
  "approvals",
  "cashbook",
  "home",
  "loans",
  "expenses",
  "corrections",
  "reports",
  "audit",
  "closing",
  "announcements",
  "changes",
  "investments",
  "votes",
  "fines",
] as const;
export type MessageModule = (typeof MODULES)[number];

/** The cookie that mirrors the member's language, so the login page can use it too. */
export const LOCALE_COOKIE = "ugff_lang";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** The saved language if it is one we support, otherwise English. */
export function toLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/** `Set-Cookie` value remembering the language for a year. Not HttpOnly: it holds no secret. */
export function localeCookie(locale: Locale): string {
  return `${LOCALE_COOKIE}=${locale}; Secure; SameSite=Lax; Path=/; Max-Age=31536000`;
}

export function localeFromCookieHeader(header: string | null): Locale | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === LOCALE_COOKIE) {
      const value = rest.join("=");
      return isLocale(value) ? value : null;
    }
  }
  return null;
}

/**
 * One literal import per file: the bundler cannot follow a computed path. A new module must be
 * added here for both languages (the Record types make forgetting that a compile error).
 */
const LOADERS: Record<Locale, { [M in MessageModule]: () => Promise<{ default: Messages[M] }> }> = {
  en: {
    common: () => import("@/messages/en/common.json"),
    auth: () => import("@/messages/en/auth.json"),
    errors: () => import("@/messages/en/errors.json"),
    settings: () => import("@/messages/en/settings.json"),
    members: () => import("@/messages/en/members.json"),
    notifications: () => import("@/messages/en/notifications.json"),
    payments: () => import("@/messages/en/payments.json"),
    approvals: () => import("@/messages/en/approvals.json"),
    cashbook: () => import("@/messages/en/cashbook.json"),
    home: () => import("@/messages/en/home.json"),
    loans: () => import("@/messages/en/loans.json"),
    expenses: () => import("@/messages/en/expenses.json"),
    corrections: () => import("@/messages/en/corrections.json"),
    reports: () => import("@/messages/en/reports.json"),
    audit: () => import("@/messages/en/audit.json"),
    closing: () => import("@/messages/en/closing.json"),
    announcements: () => import("@/messages/en/announcements.json"),
    changes: () => import("@/messages/en/changes.json"),
    investments: () => import("@/messages/en/investments.json"),
    votes: () => import("@/messages/en/votes.json"),
    fines: () => import("@/messages/en/fines.json"),
  },
  hi: {
    common: () => import("@/messages/hi/common.json"),
    auth: () => import("@/messages/hi/auth.json"),
    errors: () => import("@/messages/hi/errors.json"),
    settings: () => import("@/messages/hi/settings.json"),
    members: () => import("@/messages/hi/members.json"),
    notifications: () => import("@/messages/hi/notifications.json"),
    payments: () => import("@/messages/hi/payments.json"),
    approvals: () => import("@/messages/hi/approvals.json"),
    cashbook: () => import("@/messages/hi/cashbook.json"),
    home: () => import("@/messages/hi/home.json"),
    loans: () => import("@/messages/hi/loans.json"),
    expenses: () => import("@/messages/hi/expenses.json"),
    corrections: () => import("@/messages/hi/corrections.json"),
    reports: () => import("@/messages/hi/reports.json"),
    audit: () => import("@/messages/hi/audit.json"),
    closing: () => import("@/messages/hi/closing.json"),
    announcements: () => import("@/messages/hi/announcements.json"),
    changes: () => import("@/messages/hi/changes.json"),
    investments: () => import("@/messages/hi/investments.json"),
    votes: () => import("@/messages/hi/votes.json"),
    fines: () => import("@/messages/hi/fines.json"),
  },
};

/** Load every module for a locale as one object keyed by module name. */
export async function loadMessages(locale: Locale): Promise<Messages> {
  const [
    common,
    auth,
    errors,
    settings,
    members,
    notifications,
    payments,
    approvals,
    cashbook,
    home,
    loans,
    expenses,
    corrections,
    reports,
    audit,
    closing,
    announcements,
    changes,
    investments,
    votes,
    fines,
  ] = await Promise.all([
    LOADERS[locale].common(),
    LOADERS[locale].auth(),
    LOADERS[locale].errors(),
    LOADERS[locale].settings(),
    LOADERS[locale].members(),
    LOADERS[locale].notifications(),
    LOADERS[locale].payments(),
    LOADERS[locale].approvals(),
    LOADERS[locale].cashbook(),
    LOADERS[locale].home(),
    LOADERS[locale].loans(),
    LOADERS[locale].expenses(),
    LOADERS[locale].corrections(),
    LOADERS[locale].reports(),
    LOADERS[locale].audit(),
    LOADERS[locale].closing(),
    LOADERS[locale].announcements(),
    LOADERS[locale].changes(),
    LOADERS[locale].investments(),
    LOADERS[locale].votes(),
    LOADERS[locale].fines(),
  ]);
  return {
    common: common.default,
    auth: auth.default,
    errors: errors.default,
    settings: settings.default,
    members: members.default,
    notifications: notifications.default,
    payments: payments.default,
    approvals: approvals.default,
    cashbook: cashbook.default,
    home: home.default,
    loans: loans.default,
    expenses: expenses.default,
    corrections: corrections.default,
    reports: reports.default,
    audit: audit.default,
    closing: closing.default,
    announcements: announcements.default,
    changes: changes.default,
    investments: investments.default,
    votes: votes.default,
    fines: fines.default,
  };
}

export type Messages = {
  fines: typeof import("@/messages/en/fines.json");
  votes: typeof import("@/messages/en/votes.json");
  investments: typeof import("@/messages/en/investments.json");
  changes: typeof import("@/messages/en/changes.json");
  announcements: typeof import("@/messages/en/announcements.json");
  closing: typeof import("@/messages/en/closing.json");
  audit: typeof import("@/messages/en/audit.json");
  reports: typeof import("@/messages/en/reports.json");
  corrections: typeof import("@/messages/en/corrections.json");
  expenses: typeof import("@/messages/en/expenses.json");
  loans: typeof import("@/messages/en/loans.json");
  home: typeof import("@/messages/en/home.json");
  cashbook: typeof import("@/messages/en/cashbook.json");
  approvals: typeof import("@/messages/en/approvals.json");
  common: typeof import("@/messages/en/common.json");
  auth: typeof import("@/messages/en/auth.json");
  errors: typeof import("@/messages/en/errors.json");
  settings: typeof import("@/messages/en/settings.json");
  members: typeof import("@/messages/en/members.json");
  notifications: typeof import("@/messages/en/notifications.json");
  payments: typeof import("@/messages/en/payments.json");
};
