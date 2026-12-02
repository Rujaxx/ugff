import { describe, expect, it, vi } from "vitest";
import { withHandler } from "@/lib/http/handler";

/** The database being down is a 503 with a helpful log line, not a mystery 500. */

const req = () => new Request("http://ugff.test/api/x");
const db = {} as never;

function failWith(error: unknown) {
  return withHandler(
    async () => {
      throw error;
    },
    { db },
  )(req());
}

describe("when the database cannot be reached", () => {
  it.each([
    [
      "an AggregateError of refused connections",
      new AggregateError([Object.assign(new Error("x"), { code: "ECONNREFUSED" })]),
    ],
    [
      "an error whose cause is a timeout",
      Object.assign(new Error("q"), { cause: { code: "ETIMEDOUT" } }),
    ],
    ["a dropped connection", new Error("Connection terminated unexpectedly")],
    ["too many connections", Object.assign(new Error("q"), { code: "53300" })],
  ])("answers 503 db_unavailable for %s", async (_name, error) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await failWith(error);
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error.code).toBe("db_unavailable");
    expect(body.error.requestId).toBe(response.headers.get("x-request-id"));
    const line = String(spy.mock.calls[0]?.[0]);
    expect(line).toContain("database unreachable");
    expect(line).toContain("npm run db:dev");
    spy.mockRestore();
  });

  it("still answers 500 for an ordinary bug", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await failWith(new TypeError("boom"));
    expect(response.status).toBe(500);
    expect((await response.json()).error.code).toBe("internal_error");
    expect(String(spy.mock.calls[0]?.[0])).not.toContain("database unreachable");
    spy.mockRestore();
  });
});
