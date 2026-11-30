import type { Db } from "mongodb";

type InternalAccess = {
  _id: string;
  schemaVersion: 1;
  normalizedEmail: string;
  enabled: boolean;
  provisionedUserId?: string;
  provisioningState: "pending" | "active" | "disabled";
  operatorRef: string;
  createdAt: Date;
  updatedAt: Date;
};

export function accessCollection(db: Db) {
  return db.collection<InternalAccess>("internalAccess");
}

export function findActiveAccess(db: Db, userId: string, email?: string) {
  return accessCollection(db).findOne({
    provisionedUserId: userId,
    enabled: true,
    provisioningState: "active",
    ...(email === undefined ? {} : { normalizedEmail: email }),
  });
}
