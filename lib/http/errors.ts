/**
 * One stable list of machine-readable error codes (PLAN section 5), each with its HTTP status
 * from the FRD: 400 invalid input, 401 no session, 403 not allowed, 404 not found,
 * 409 conflict (duplicate or wrong state), 410 gone (expired invite), 422 rule broken.
 */
export const ERROR_STATUS = {
  invalid_input: 400,
  unauthenticated: 401,
  forbidden: 403,
  bad_origin: 403,
  account_locked: 403,
  not_found: 404,
  invite_invalid: 404,
  invite_expired: 410,
  invite_used: 409,
  duplicate_payment: 409,
  wrong_state: 409,
  phone_taken: 409,
  email_taken: 409,
  loan_active_exists: 409,
  insufficient_funds: 422,
  period_closed: 422,
  installments_mismatch: 422,
  limit_exceeded: 422,
  self_approval: 422,
  last_owner: 422,
  last_role: 422,
  batch_too_large: 422,
  internal_error: 500,
  db_unavailable: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** An error the caller can understand and act on. Anything else becomes a generic 500. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly field?: string;
  /** Sent as the Retry-After header (lockouts), so the UI can show a countdown. */
  readonly retryAfterSeconds?: number;

  constructor(
    code: ErrorCode,
    message: string,
    options: { field?: string; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.field = options.field;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export interface ErrorBody {
  error: { code: ErrorCode; message: string; field?: string; requestId: string };
}

/** The envelope every failed API call returns. */
export function errorBody(error: AppError, requestId: string): ErrorBody {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.field ? { field: error.field } : {}),
      requestId,
    },
  };
}
