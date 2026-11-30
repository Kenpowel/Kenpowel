export type ErrorCode =
  | "validation_failed"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "duplicate"
  | "approval_required"
  | "approval_stale"
  | "booking_conflict"
  | "suppressed"
  | "account_paused"
  | "campaign_paused"
  | "credentials_expired"
  | "rate_limited"
  | "ambiguous_timeout"
  | "provider_error"
  | "unsupported_capability"
  | "invalid_signature"
  | "internal";

const STATUS: Record<ErrorCode, number> = {
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  duplicate: 409,
  approval_required: 409,
  approval_stale: 409,
  booking_conflict: 409,
  suppressed: 422,
  account_paused: 423,
  campaign_paused: 423,
  credentials_expired: 424,
  rate_limited: 429,
  ambiguous_timeout: 504,
  provider_error: 502,
  unsupported_capability: 422,
  invalid_signature: 401,
  internal: 500,
};

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = STATUS[code];
  }
  toJSON() {
    return { error: { code: this.code, message: this.message, details: this.details ?? null } };
  }
}

/** Provider asked us to slow down. retryAfterMs comes from the Retry-After header when present. */
export class RateLimitError extends AppError {
  constructor(readonly retryAfterMs: number, message = "Provider rate limit reached") {
    super("rate_limited", message, { retryAfterMs });
  }
}

/** The provider may or may not have performed the write. Reconcile before retrying. */
export class AmbiguousTimeoutError extends AppError {
  constructor(message = "Provider timed out; outcome unknown") {
    super("ambiguous_timeout", message);
  }
}

export class CredentialsExpiredError extends AppError {
  constructor(message = "Connected account credentials have expired; reconnect the account") {
    super("credentials_expired", message);
  }
}

export class ProviderError extends AppError {
  constructor(message: string, readonly retryable: boolean, details?: Record<string, unknown>) {
    super("provider_error", message, details);
  }
}

export function isRetryable(e: unknown): boolean {
  if (e instanceof RateLimitError || e instanceof AmbiguousTimeoutError) return true;
  if (e instanceof ProviderError) return e.retryable;
  if (e instanceof AppError) return false;
  return true; // unknown errors (network, crashes) are retried within bounds
}
