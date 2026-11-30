import { AmbiguousTimeoutError, CredentialsExpiredError, ProviderError, RateLimitError } from "../../core/errors.js";

export interface HttpOpts {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit;
  timeoutMs?: number;
  /** A write whose outcome is unknown on timeout: raise AmbiguousTimeoutError so the caller reconciles before retrying. */
  ambiguousOnTimeout?: boolean;
}

/** fetch wrapper mapping provider failures onto the queue's error taxonomy. */
export async function providerFetch(url: string, opts: HttpOpts = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? "GET", headers: opts.headers, body: opts.body, signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000) });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    if (timeout && opts.ambiguousOnTimeout) throw new AmbiguousTimeoutError();
    throw new ProviderError(timeout ? "Provider request timed out" : `Network error: ${(e as Error).message}`, true);
  }
  if (res.status === 429) {
    const ra = Number(res.headers.get("retry-after"));
    throw new RateLimitError(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 60_000);
  }
  if (res.status === 401) throw new CredentialsExpiredError();
  if (res.status >= 500) throw new ProviderError(`Provider error ${res.status}`, true);
  return res;
}

export async function json<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError(`Provider returned non-JSON (${res.status})`, res.status >= 500);
  }
}
