import type { ClientSession, Db } from "mongodb";

type Bucket = {
  _id: string;
  subjectHash: string;
  action: string;
  windowStart: Date;
  expiresAt: Date;
};

export async function incrementRateBucket(
  db: Db,
  bucket: Bucket,
  now: Date,
  session: ClientSession,
) {
  const result = await db
    .collection<Bucket & { count: number }>("rateLimitBuckets")
    .findOneAndUpdate(
      { _id: bucket._id },
      {
        $inc: { count: 1 },
        $set: { updatedAt: now },
        $setOnInsert: { ...bucket, schemaVersion: 1, createdAt: now },
      },
      { upsert: true, returnDocument: "after", session },
    );
  if (!result) throw new Error("The rate-limit bucket could not be recorded.");
  return result.count;
}
