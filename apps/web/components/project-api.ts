export class ProjectRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function projectApi<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 15_000,
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeout])
    : timeout;
  const response = await fetch(url, { cache: "no-store", ...init, signal });
  if (response.status === 204) return undefined as T;
  const body = await response.json();
  if (!response.ok)
    throw new ProjectRequestError(
      response.status,
      body.error?.message ?? "The project request failed.",
      body.error?.code,
    );
  return body as T;
}

export function jsonCommand(
  method: "POST" | "PATCH" | "DELETE",
  body: unknown,
  key?: string,
  ownerId?: string,
): RequestInit {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (key) headers.set("Idempotency-Key", key);
  if (ownerId) headers.set("X-Studio-Account", ownerId);
  return { method, headers, body: JSON.stringify(body) };
}
