import { randomBytes } from "node:crypto";
import { type Db, MongoServerError } from "mongodb";
import { HttpError } from "../http.ts";
import { transaction } from "../jobs/repository.ts";
import { base, getProject, hash } from "../projects/repository.ts";
import {
  countConnectionIntents,
  pauseConnectionIntents,
} from "../publishing/store.ts";
import { encryptToken, type InstagramConfig } from "./config.ts";
import type {
  exchangeInstagramCode,
  InstagramAccount,
} from "./provider.ts";

type Base = ReturnType<typeof base>;
type Connection = Base & {
  revision: number;
  oauthEpoch: number;
  destinationEpoch: number;
  appId?: string;
  instagramUserId?: string;
  username?: string;
  accountType?: InstagramAccount["type"];
  encryptedToken?: ReturnType<typeof encryptToken>;
  expiresAt?: Date;
};
type Receipt = Base & {
  stateHash: string;
  initiatingSessionHash: string;
  configHash: string;
  epoch: number;
  expiresAt: Date;
  returnProjectId?: string;
  state: "pending" | "exchanging" | "consumed" | "failed";
};
export const connections = (db: Db) =>
  db.collection<Connection>("instagramConnections");
const receipts = (db: Db) => db.collection<Receipt>("oauthStates");
const commands = (db: Db) =>
  db.collection<
    Base & {
      keyHash: string;
      requestHash: string;
      response: ReturnType<typeof disconnectView>;
    }
  >("instagramCommands");
const configHash = (config: InstagramConfig) =>
  hash(
    JSON.stringify([
      config.appId,
      config.redirect,
      config.version,
      config.keyId,
    ]),
  );
const expiresSoonMs = 7 * 86_400_000;

function view(
  row: Connection,
  appId?: string,
  publishingEnabled = false,
  pendingIntentCount = 0,
) {
  const account =
    row.instagramUserId && row.username && row.accountType
      ? {
          id: row.instagramUserId,
          username: row.username,
          type: row.accountType,
        }
      : null;
  const remaining = (row.expiresAt?.getTime() ?? 0) - Date.now();
  const state:
    | "connected"
    | "expiring"
    | "reconnect_required"
    | "disconnected" = !account
    ? "disconnected"
    : remaining <= 0 || (appId && row.appId !== appId)
      ? "reconnect_required"
      : remaining <= expiresSoonMs
        ? "expiring"
        : "connected";
  return {
    id: row._id,
    revision: row.revision,
    state,
    account,
    destinationEpoch: row.destinationEpoch,
    provider: "instagram" as const,
    page: null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    publishingAvailable:
      publishingEnabled && (state === "connected" || state === "expiring"),
    pendingIntentCount,
  };
}

export async function readConnection(
  db: Db,
  ownerId: string,
  appId?: string,
  publishingEnabled = false,
) {
  const row = await connections(db).findOne({ ownerId });
  return row
    ? view(
        row,
        appId,
        publishingEnabled,
        await countConnectionIntents(db, ownerId, row._id),
      )
    : null;
}

export async function beginConnection(
  db: Db,
  ownerId: string,
  sessionId: string,
  config: InstagramConfig,
  returnProjectId?: string,
) {
  if (returnProjectId) await getProject(db, ownerId, returnProjectId);
  const nonce = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 600_000);
  const { _id, schemaVersion, createdAt } = base("igc", ownerId, now);
  await transaction(db, async (session) => {
    const row = await connections(db).findOneAndUpdate(
      { ownerId },
      {
        $setOnInsert: {
          _id,
          ownerId,
          schemaVersion,
          createdAt,
          revision: 1,
          destinationEpoch: 1,
        },
        $inc: { oauthEpoch: 1 },
        $currentDate: { updatedAt: true },
      },
      { session, upsert: true, returnDocument: "after" },
    );
    if (!row) throw new Error("Instagram connection was not initialized.");
    await receipts(db).insertOne(
      {
        ...base("oas", ownerId, now),
        stateHash: hash(nonce),
        initiatingSessionHash: hash(sessionId),
        configHash: configHash(config),
        expiresAt,
        epoch: row.oauthEpoch,
        ...(returnProjectId ? { returnProjectId } : {}),
        state: "pending",
      },
      { session },
    );
  });
  return { nonce, expiresAt: expiresAt.toISOString() };
}

export async function claimConnection(
  db: Db,
  ownerId: string,
  sessionId: string,
  config: InstagramConfig,
  state: string,
) {
  const current = await connections(db).findOne(
    { ownerId },
    { projection: { oauthEpoch: 1 } },
  );
  if (!current) return null;
  return receipts(db).findOneAndUpdate(
    {
      ownerId,
      stateHash: hash(state),
      initiatingSessionHash: hash(sessionId),
      configHash: configHash(config),
      epoch: current.oauthEpoch,
      state: "pending",
      expiresAt: { $gt: new Date() },
    },
    { $set: { state: "exchanging" }, $currentDate: { updatedAt: true } },
    { returnDocument: "after" },
  );
}

export function failConnection(db: Db, receipt: Receipt) {
  return receipts(db).updateOne(
    { _id: receipt._id, state: "exchanging" },
    { $set: { state: "failed" }, $currentDate: { updatedAt: true } },
  );
}

export async function finishConnection(
  db: Db,
  receipt: Receipt,
  config: InstagramConfig,
  result: Awaited<ReturnType<typeof exchangeInstagramCode>>,
) {
  try {
    return await transaction(db, async (session) => {
      const row = await connections(db).findOne(
        { ownerId: receipt.ownerId, oauthEpoch: receipt.epoch },
        { session },
      );
      if (!row || receipt.expiresAt <= new Date()) return false;
      const consumed = await receipts(db).updateOne(
        {
          _id: receipt._id,
          state: "exchanging",
          expiresAt: { $gt: new Date() },
        },
        { $set: { state: "consumed" }, $currentDate: { updatedAt: true } },
        { session },
      );
      if (consumed.matchedCount !== 1) return false;
      const changed = Boolean(
        row.instagramUserId &&
          (row.instagramUserId !== result.account.id ||
            row.username !== result.account.username ||
            row.appId !== config.appId),
      );
      if (row.instagramUserId)
        await pauseConnectionIntents(db, row.ownerId, row._id, session);
      await connections(db).updateOne(
        { _id: row._id },
        {
          $set: {
            appId: config.appId,
            instagramUserId: result.account.id,
            username: result.account.username,
            accountType: result.account.type,
            expiresAt: result.expiresAt,
            encryptedToken: encryptToken(
              config,
              row.ownerId,
              row._id,
              result.token,
            ),
          },
          $inc: { revision: 1, destinationEpoch: changed ? 1 : 0 },
          $currentDate: { updatedAt: true },
        },
        { session },
      );
      return true;
    });
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000)
      throw new HttpError(
        409,
        "INSTAGRAM_ACCOUNT_CONFLICT",
        "This Instagram account is already connected.",
      );
    throw error;
  }
}

function disconnectView(
  row: Connection,
  status: Awaited<ReturnType<typeof pauseConnectionIntents>>,
) {
  return {
    connection: view(row),
    ...status,
  };
}

export function disconnectInstagram(
  db: Db,
  ownerId: string,
  key: string,
  expectedRevision: number,
) {
  const keyHash = hash(key);
  const requestHash = hash(String(expectedRevision));
  return transaction(db, async (session) => {
    const previous = await commands(db).findOne(
      { ownerId, keyHash },
      { session },
    );
    if (previous) {
      if (previous.requestHash !== requestHash)
        throw new HttpError(
          409,
          "IDEMPOTENCY_KEY_REUSED",
          "Use the original disconnect request with this command key.",
        );
      return { data: previous.response, replayed: true };
    }
    const row = await connections(db).findOneAndUpdate(
      { ownerId, revision: expectedRevision },
      {
        $unset: {
          appId: "",
          instagramUserId: "",
          username: "",
          accountType: "",
          encryptedToken: "",
          expiresAt: "",
        },
        $inc: { revision: 1, oauthEpoch: 1, destinationEpoch: 1 },
        $currentDate: { updatedAt: true },
      },
      { session, returnDocument: "after" },
    );
    if (!row)
      throw new HttpError(
        409,
        "REVISION_CONFLICT",
        "Connection changed. Refresh before disconnecting.",
      );
    const data = disconnectView(
      row,
      await pauseConnectionIntents(db, ownerId, row._id, session),
    );
    await commands(db).insertOne(
      {
        ...base("igcmd", ownerId, new Date()),
        keyHash,
        requestHash,
        response: data,
      },
      { session },
    );
    return { data, replayed: false };
  });
}
