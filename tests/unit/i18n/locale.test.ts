import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_COOKIE,
  localeCookie,
  localeFromCookieHeader,
  toLocale,
} from "@/lib/i18n";

describe("locale helpers", () => {
  it("accepts only the supported languages", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("hi")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });

  it("falls back to English for anything else", () => {
    expect(toLocale("hi")).toBe("hi");
    expect(toLocale("fr")).toBe(DEFAULT_LOCALE);
    expect(toLocale(null)).toBe(DEFAULT_LOCALE);
  });

  it("reads the language cookie from a header", () => {
    expect(localeFromCookieHeader(`a=1; ${LOCALE_COOKIE}=hi; b=2`)).toBe("hi");
    expect(localeFromCookieHeader(`${LOCALE_COOKIE}=xx`)).toBeNull();
    expect(localeFromCookieHeader("a=1")).toBeNull();
    expect(localeFromCookieHeader(null)).toBeNull();
  });

  it("writes a long-lived cookie that holds no secret", () => {
    const cookie = localeCookie("hi");
    expect(cookie).toContain(`${LOCALE_COOKIE}=hi`);
    expect(cookie).toContain("Max-Age=31536000");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("HttpOnly");
  });
});

describe("loadMessages", () => {
  it("loads every module in each language", async () => {
    const { loadMessages, MODULES } = await import("@/lib/i18n");
    const en = await loadMessages("en");
    const hi = await loadMessages("hi");
    expect(Object.keys(en).sort()).toEqual([...MODULES].sort());
    expect(Object.keys(hi).sort()).toEqual([...MODULES].sort());
    expect(en.common.nav.home).toBe("Home");
    expect(hi.common.nav.home).toBe("होम");
  });
});
