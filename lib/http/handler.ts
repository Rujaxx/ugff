import { isIP } from "node:net";
import type { z } from "zod";
import { ZodError } from "zod";
import { tokenFromCookieHeader, readSession, type Session } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db/client";
import { HoldChange, requestInfo } from "@/lib/held/context";
import { matchRoute } from "@/lib/held/match";
import { holdChange } from "@/lib/services/held-changes";
import { AppError, errorBody } from "@/lib/http/errors";

/**
 * The one wrapper every API route goes through:
 *   request id -> Origin check (state-changing methods) -> your function -> { data } envelope
 * and any thrown error becomes `{ error: { code, message, field?, requestId } }`.
 * Route files stay thin: requireSession -> requireRole -> body(schema) -> service.
 */

export interface HandlerContext<P> {
  req: Request;
  params: P;
  requestId: string;
  /** Client IP from the proxy header, or null. For the audit log. */
  ip: string | null;
  db: Db;
  /** The signed-in member, or a 401. Cached for the request. */
  requireSession(): Promise<Session>;
  /** Parse the JSON body with a Zod schema; 400 with the field name on failure. */
  body<S extends z.ZodType>(schema: S): Promise<z.output<S>>;
  /** Parse the query string with a Zod schema; 400 with the field name on failure. */
  query<S extends z.ZodType>(schema: S): z.output<S>;
}

export interface HandlerDeps {
  /** Tests inject their own database; the app uses the shared pool. */
  db?: Db;
}

type RouteContext<P> = { params?: Promise<P> };

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function originMatches(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return false;
  if (origin === new URL(req.url).origin) return true;
  // The server can see itself as `localhost` while the browser used the machine's address (a phone
  // on the home Wi-Fi in dev) or a proxy's public name. The browser's own Host header is what it
  // really connected to. A page on another site always sends its own origin, so it still fails.
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))?.split(",")[0];
  try {
    return host !== undefined && new URL(origin).host === host.trim();
  } catch {
    return false;
  }
}

function clientIp(req: Request): string | null {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const candidate = forwarded || req.headers.get("x-real-ip")?.trim();
  return candidate && isIP(candidate) ? candidate : null;
}

function invalidInput(error: ZodError): AppError {
  const issue = error.issues[0];
  const field = issue?.path.map(String).join(".");
  return new AppError("invalid_input", issue?.message ?? "Invalid input.", {
    field: field || undefined,
  });
}

function parseWith<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw invalidInput(result.error);
  return result.data;
}

/** Error codes that mean "could not reach, or lost, the database" rather than "our code is wrong". */
const UNREACHABLE = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "57P01", // admin shutdown
  "57P03", // cannot connect now
  "53300", // too many connections
]);

/** Every code carried by an error, its cause chain and (for AggregateError) its parts. */
function codesOf(error: unknown, depth = 0): string[] {
  if (!error || typeof error !== "object" || depth > 4) return [];
  const e = error as { code?: unknown; cause?: unknown; errors?: unknown };
  const own = typeof e.code === "string" ? [e.code] : [];
  const parts = Array.isArray(e.errors) ? e.errors : [];
  return [...own, ...codesOf(e.cause, depth + 1), ...parts.flatMap((x) => codesOf(x, depth + 1))];
}

/** The code that shows the database is unreachable, or null when this is some other failure. */
function unreachableCode(error: unknown): string | null {
  const found = codesOf(error).find((code) => UNREACHABLE.has(code));
  if (found) return found;
  // node-postgres drops an established connection without a code.
  if (
    error instanceof Error &&
    /connection terminated|timeout exceeded when trying to connect/i.test(error.message)
  ) {
    return "CONNECTION_LOST";
  }
  return null;
}

function withRequestId(response: Response, requestId: string): Response {
  // A fresh Response, because some responses (redirects, fetch results) have immutable headers.
  const headers = new Headers(response.headers);
  headers.set("x-request-id", requestId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Keep a Vice Chairman's change for the Chairman and answer 202. */
async function holdRequest(
  req: Request,
  copy: Request,
  db: Db,
  requestId: string,
): Promise<Response | null> {
  const token = tokenFromCookieHeader(req.headers.get("cookie"));
  const session = token ? await readSession(db, token) : null;
  const match = matchRoute(req.method.toUpperCase(), new URL(req.url).pathname);
  if (!session || !match) return null;
  let body: unknown = null;
  try {
    body = await copy.json();
  } catch {
    body = null;
  }
  const change = await db.transaction((tx) =>
    holdChange(tx, {
      actor: session,
      route: match.key,
      params: match.params,
      body,
      ip: clientIp(req),
    }),
  );
  return withRequestId(
    Response.json({ data: { held: true, changeId: change.id } }, { status: 202 }),
    requestId,
  );
}

export function withHandler<P = Record<string, string>>(
  fn: (ctx: HandlerContext<P>) => Promise<unknown>,
  deps: HandlerDeps = {},
): (req: Request, routeContext?: RouteContext<P>) => Promise<Response> {
  return async (req, routeContext) => {
    const requestId = crypto.randomUUID();
    const outer = requestInfo.getStore();
    const applying = outer?.applying;
    // A Vice Chairman's change is kept as sent, so keep a copy of the body before it is read.
    const copy = MUTATING.has(req.method.toUpperCase()) && !applying ? req.clone() : null;
    try {
      if (MUTATING.has(req.method.toUpperCase()) && !applying && !originMatches(req)) {
        throw new AppError("bad_origin", "This request did not come from this site.");
      }

      const db = deps.db ?? getDb();
      let session: Promise<Session> | undefined;
      const ctx: HandlerContext<P> = {
        req,
        params: ((await routeContext?.params) ?? {}) as P,
        requestId,
        ip: clientIp(req),
        db,
        requireSession() {
          if (applying) return Promise.resolve(applying.session);
          session ??= (async () => {
            const token = tokenFromCookieHeader(req.headers.get("cookie"));
            const found = token ? await readSession(db, token) : null;
            if (!found) throw new AppError("unauthenticated", "Please sign in.");
            return found;
          })();
          return session;
        },
        async body(schema) {
          let raw: unknown;
          try {
            raw = await req.json();
          } catch {
            throw new AppError("invalid_input", "The request body must be valid JSON.");
          }
          return parseWith(schema, raw);
        },
        query(schema) {
          const params = new URL(req.url).searchParams;
          return parseWith(schema, Object.fromEntries(params.entries()));
        },
      };

      const result = await requestInfo.run({ method: req.method.toUpperCase(), applying }, () =>
        fn(ctx),
      );
      const response =
        result instanceof Response ? result : Response.json({ data: result ?? null });
      return withRequestId(response, requestId);
    } catch (error) {
      if (error instanceof HoldChange && copy) {
        const held = await holdRequest(req, copy, deps.db ?? getDb(), requestId);
        if (held) return held;
      }
      const known =
        error instanceof AppError ? error : error instanceof ZodError ? invalidInput(error) : null;
      if (known) {
        const headers = known.retryAfterSeconds
          ? { "retry-after": String(known.retryAfterSeconds) }
          : undefined;
        return withRequestId(
          Response.json(errorBody(known, requestId), { status: known.status, headers }),
          requestId,
        );
      }
      const where = `${req.method} ${new URL(req.url).pathname}`;
      const unreachable = unreachableCode(error);
      if (unreachable) {
        // Not a bug in the request: the database is down or full. Say so, and say what to try.
        console.error(
          `[${requestId}] ${where} failed: database unreachable (${unreachable}). ` +
            "Is Postgres running? Locally: npm run db:dev, and check DATABASE_URL in .env.",
        );
        const busy = new AppError(
          "db_unavailable",
          "The service is busy. Please try again in a moment.",
        );
        return withRequestId(
          Response.json(errorBody(busy, requestId), { status: busy.status }),
          requestId,
        );
      }
      // Log what is safe to log: never the message (it can carry SQL parameters) or the body.
      const cause = (error as { cause?: { code?: string } } | null)?.cause;
      console.error(
        `[${requestId}] ${where} failed: ` +
          `${error instanceof Error ? error.name : "unknown"}${cause?.code ? ` (${cause.code})` : ""}`,
      );
      const generic = new AppError("internal_error", "Something went wrong. Please try again.");
      return withRequestId(
        Response.json(errorBody(generic, requestId), { status: 500 }),
        requestId,
      );
    }
  };
}
