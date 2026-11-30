import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";

const validEnv = {
  DATABASE_URL: "postgresql://user:secret-password@host/db?sslmode=require",
  SESSION_SECRET: "x".repeat(32),
};

describe("loadConfig", () => {
  it("accepts a minimal valid environment", () => {
    const config = loadConfig(validEnv);
    expect(config.DATABASE_URL).toBe(validEnv.DATABASE_URL);
    expect(config.NODE_ENV).toBe("development");
    expect(config.CRON_SECRET).toBeUndefined();
  });

  it("throws when DATABASE_URL is missing", () => {
    expect(() => loadConfig({ SESSION_SECRET: validEnv.SESSION_SECRET })).toThrow(/DATABASE_URL/);
  });

  it("throws when SESSION_SECRET is too short", () => {
    expect(() => loadConfig({ ...validEnv, SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
  });

  it("treats empty optional variables as unset", () => {
    const config = loadConfig({ ...validEnv, CRON_SECRET: "", OWNER_PHONE: "" });
    expect(config.CRON_SECRET).toBeUndefined();
    expect(config.OWNER_PHONE).toBeUndefined();
  });

  it("accepts the owner phone in any supported format and normalises it", () => {
    expect(loadConfig({ ...validEnv, OWNER_PHONE: " 98765 43210 " }).OWNER_PHONE).toBe(
      "+919876543210",
    );
    expect(loadConfig({ ...validEnv, OWNER_PHONE: "+919876543210" }).OWNER_PHONE).toBe(
      "+919876543210",
    );
  });

  it("rejects an invalid optional value", () => {
    expect(() => loadConfig({ ...validEnv, OWNER_PHONE: "12345" })).toThrow(/OWNER_PHONE/);
  });

  it("never puts secret values in the error message", () => {
    try {
      loadConfig({
        DATABASE_URL: "not-a-url-with-secret-token-abc",
        SESSION_SECRET: "tiny-secret",
      });
      throw new Error("expected loadConfig to throw");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).not.toContain("secret-token-abc");
      expect(message).not.toContain("tiny-secret");
    }
  });
});
