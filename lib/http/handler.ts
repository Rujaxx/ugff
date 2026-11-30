import { isIP } from "node:net";
import type { z } from "zod";
import { ZodError } from "zod";
import { tokenFromCookieHeader, readSession, type Session } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db/client";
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
  return origin === new URL(req.url).origin;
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

export function withHandler<P = Record<string, string>>(
  fn: (ctx: HandlerContext<P>) => Promise<unknown>,
  deps: HandlerDeps = {},
): (req: Request, routeContext?: RouteContext<P>) => Promise<Response> {
  return async (req, routeContext) => {
    const requestId = crypto.randomUUID();
    try {
      if (MUTATING.has(req.method.toUpperCase()) && !originMatches(req)) {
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

      const result = await fn(ctx);
      const response =
        result instanceof Response ? result : Response.json({ data: result ?? null });
      return withRequestId(response, requestId);
    } catch (error) {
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
      // Log what is safe to log: never the message (it can carry SQL parameters) or the body.
      const cause = (error as { cause?: { code?: string } } | null)?.cause;
      console.error(
        `[${requestId}] ${req.method} ${new URL(req.url).pathname} failed: ` +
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
