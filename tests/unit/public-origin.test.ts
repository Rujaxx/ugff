import { describe, expect, it } from "vitest";
import { publicOrigin } from "@/lib/http/public-origin";

const req = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

describe("publicOrigin", () => {
  it("prefers APP_URL and drops a trailing slash", () => {
    expect(publicOrigin(req("http://localhost:3000/api/x"), "https://ugff.vercel.app/")).toBe(
      "https://ugff.vercel.app",
    );
  });

  it("uses the host and protocol the proxy reports", () => {
    const r = req("http://localhost:3000/api/x", {
      "x-forwarded-host": "ugff.vercel.app",
      "x-forwarded-proto": "https",
    });
    expect(publicOrigin(r, undefined)).toBe("https://ugff.vercel.app");
  });

  it("falls back to the request's own address", () => {
    expect(publicOrigin(req("http://localhost:3000/api/x"), undefined)).toBe(
      "http://localhost:3000",
    );
  });
});
