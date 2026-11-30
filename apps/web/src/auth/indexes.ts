import type { Db, IndexDescription } from "mongodb";

const indexes: Record<string, IndexDescription[]> = {
  user: [{ name: "user_email_uidx", key: { email: 1 }, unique: true }],
  account: [{ name: "account_userId_idx", key: { userId: 1 } }],
  session: [
    { name: "session_token_uidx", key: { token: 1 }, unique: true },
    { name: "session_userId_idx", key: { userId: 1 } },
  ],
  verification: [
    { name: "verification_identifier_idx", key: { identifier: 1 } },
  ],
};

export async function setupAuthIndexes(db: Db) {
  for (const [collection, definitions] of Object.entries(indexes)) {
    await db.collection(collection).createIndexes(definitions);
  }
  await verifyAuthIndexes(db);
}

export async function verifyAuthIndexes(db: Db) {
  for (const [collection, definitions] of Object.entries(indexes)) {
    const actual = await db.collection(collection).indexes();
    for (const expected of definitions) {
      const index = actual.find((entry) => entry.name === expected.name);
      if (
        !index ||
        JSON.stringify(index.key) !== JSON.stringify(expected.key) ||
        Boolean(index.unique) !== Boolean(expected.unique) ||
        index.partialFilterExpression ||
        index.sparse ||
        index.collation ||
        index.hidden ||
        index.expireAfterSeconds !== undefined
      ) {
        throw new Error(
          "Run auth:setup to install the required Better Auth indexes.",
        );
      }
    }
  }
}
