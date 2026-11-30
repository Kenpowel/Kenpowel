// Client transport. In server mode requests go to the Node API; in the hosted
// browser demo the same route table runs in-page against an in-memory store.
export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly details?: Record<string, unknown> | null) {
    super(message);
  }
}

export interface Transport {
  mode: "server" | "browser";
  request(method: string, path: string, query?: Record<string, string | undefined>, body?: unknown): Promise<unknown>;
  loginOptions(): Promise<{ userId: string; name: string; role: string; workspace: string; workspaceId: string }[]>;
  login(userId: string): Promise<void>;
  logout(): Promise<void>;
  subscribe?(fn: () => void): () => void;
}

const qs = (q?: Record<string, string | undefined>) => {
  const p = Object.entries(q ?? {}).filter(([, v]) => v !== undefined && v !== "") as [string, string][];
  return p.length ? `?${new URLSearchParams(p)}` : "";
};

export const httpTransport: Transport = {
  mode: "server",
  async request(method, path, query, body) {
    const res = await fetch(path + qs(query), { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: "same-origin" });
    const data = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string; details?: Record<string, unknown> } };
    if (!res.ok) throw new ApiError(data.error?.code ?? "internal", data.error?.message ?? `Request failed (${res.status})`, res.status, data.error?.details);
    return data;
  },
  async loginOptions() {
    return (await this.request("GET", "/api/login-options")) as Awaited<ReturnType<Transport["loginOptions"]>>;
  },
  async login(userId) {
    await this.request("POST", "/api/login", undefined, { userId });
  },
  async logout() {
    await this.request("POST", "/api/logout", undefined, {});
  },
};

let transport: Transport = httpTransport;
export function setTransport(t: Transport) {
  transport = t;
}
export function getTransport() {
  return transport;
}

export const api = {
  get: <T = unknown>(path: string, query?: Record<string, string | undefined>) => transport.request("GET", path, query) as Promise<T>,
  post: <T = unknown>(path: string, body: unknown = {}) => transport.request("POST", path, undefined, body) as Promise<T>,
  patch: <T = unknown>(path: string, body: unknown) => transport.request("PATCH", path, undefined, body) as Promise<T>,
};
