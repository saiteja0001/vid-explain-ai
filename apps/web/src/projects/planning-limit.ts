import { type ClientSession, type Db, MongoServerError } from "mongodb";
import { incrementRateBucket } from "../db/rate-limits.ts";
import { HttpError } from "../http.ts";
import { hash } from "./repository.ts";

const action = "planning";
const windowMs = 60_000;
const limit = 10;

export class PlanningRateLimitError extends HttpError {
  readonly retryAfter: number;

  constructor(retryAfter: number) {
    super(
      429,
      "RATE_LIMITED",
      "Too many planning requests. Try again in a minute.",
    );
    this.retryAfter = retryAfter;
  }
}

export async function reservePlanningAttempt(
  db: Db,
  owner: string,
  session: ClientSession,
) {
  const now = new Date();
  const start = Math.floor(now.getTime() / windowMs) * windowMs;
  const expiry = start + windowMs;
  const subjectHash = hash(JSON.stringify([action, owner]));
  const count = await incrementRateBucket(
    db,
    {
      _id: `rate_${hash(`${subjectHash}:${start}`).slice(0, 32)}`,
      subjectHash,
      action,
      windowStart: new Date(start),
      expiresAt: new Date(expiry),
    },
    now,
    session,
  );
  if (count > limit)
    throw new PlanningRateLimitError(
      Math.max(1, Math.ceil((expiry - Date.now()) / 1_000)),
    );
}

export async function withPlanningRetry<T>(accept: () => Promise<T>) {
  try {
    return await accept();
  } catch (error) {
    // Concurrent commands on different projects can initialize the same rate bucket.
    if (error instanceof MongoServerError && error.code === 11000) {
      const id = error.keyValue?._id;
      if (
        error.keyValue?.action === action ||
        (typeof id === "string" && id.startsWith("rate_"))
      )
        return accept();
    }
    throw error;
  }
}
