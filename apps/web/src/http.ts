const bodyLimit = 256 * 1024;

export class HttpError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function verifyOrigin(request: Request, origin: string) {
  if (request.headers.get("origin") !== origin) {
    throw new HttpError(
      403,
      "INVALID_ORIGIN",
      "Open the studio at its configured address and try again.",
    );
  }
}

export async function readJson(request: Request) {
  const type = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (type !== "application/json") {
    throw new HttpError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Send an application/json request.",
    );
  }
  if (Number(request.headers.get("content-length")) > bodyLimit) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "The request is too large.");
  }

  const reader = request.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let text = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > bodyLimit) {
          throw new HttpError(
            413,
            "PAYLOAD_TOO_LARGE",
            "The request is too large.",
          );
        }
        text += decoder.decode(value, { stream: true });
      }
      return JSON.parse(text + decoder.decode()) as unknown;
    } catch (error) {
      await reader.cancel().catch(() => {});
      if (error instanceof HttpError) throw error;
    } finally {
      reader.releaseLock();
    }
  }
  throw new HttpError(400, "INVALID_JSON", "Send a valid JSON request body.");
}
