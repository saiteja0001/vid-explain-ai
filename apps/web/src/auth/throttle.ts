import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { Db } from "mongodb";
import { incrementRateBucket } from "../db/rate-limits.ts";

const windowSize = 15 * 60 * 1_000;
const signInAction = "sign-in";

export class SignInRateLimitError extends Error {
  retryAfter: number;

  constructor(expiresAt: Date) {
    super("Too many sign-in attempts. Try again later.");
    this.retryAfter = Math.max(
      1,
      Math.ceil((expiresAt.getTime() - Date.now()) / 1_000),
    );
  }
}

function sourceAddress(headers: Headers) {
  const address =
    process.env.VERCEL === "1"
      ? headers.get("x-vercel-forwarded-for")?.trim()
      : undefined;
  return address && isIP(address) ? address : "unavailable";
}

export async function reserveSignInAttempt(
  db: Db,
  secret: string,
  email: string,
  credentialHash: string | null | undefined,
  headers: Headers,
) {
  const now = new Date();
  const start = Math.floor(now.getTime() / windowSize) * windowSize;
  const windowStart = new Date(start);
  const expiresAt = new Date(start + windowSize);
  const hmac = (input: string) =>
    createHmac("sha256", secret).update(input).digest("hex");
  const subjects = [
    { subjectHash: hmac(`sign-in:ip:${sourceAddress(headers)}`), limit: 30 },
    // A successful reset changes the credential hash and starts a fresh email quota.
    {
      subjectHash: hmac(`sign-in:email:${email}:${credentialHash ?? ""}`),
      limit: 5,
    },
  ].map((subject) => ({
    ...subject,
    id: `rate_${hmac(`${subject.subjectHash}:${start}`).slice(0, 32)}`,
  }));
  const buckets = db.collection<{ _id: string; count: number }>(
    "rateLimitBuckets",
  );

  await db.client.withSession((session) =>
    session.withTransaction(async () => {
      for (const { id, subjectHash, limit } of subjects) {
        const count = await incrementRateBucket(
          db,
          {
            _id: id,
            subjectHash,
            action: signInAction,
            windowStart,
            expiresAt,
          },
          now,
          session,
        );
        if (count > limit) throw new SignInRateLimitError(expiresAt);
      }
    }),
  );

  // Successful authentication releases its reservation. Failures stay in the bucket.
  return () =>
    buckets.updateMany(
      { _id: { $in: subjects.map(({ id }) => id) }, count: { $gt: 0 } },
      { $inc: { count: -1 }, $set: { updatedAt: new Date() } },
    );
}
