import { type Db, MongoServerError } from "mongodb";
import { HttpError } from "../http.ts";
import { base } from "../projects/repository.ts";
import { voicePreset } from "../projects/voice.ts";
import {
  defaultPreferences,
  type PreferencePatch,
  type Preferences,
  validTimezone,
} from "./contracts.ts";

type Record = ReturnType<typeof base> & Preferences;
const records = (db: Db) => db.collection<Record>("preferences");
const view = ({
  revision,
  timezone,
  defaultVoicePreset,
}: Preferences): Preferences => ({ revision, timezone, defaultVoicePreset });
const conflict = () =>
  new HttpError(
    409,
    "REVISION_CONFLICT",
    "Settings changed. Compare the saved preferences before trying again.",
  );

export async function readPreferences(db: Db, ownerId: string) {
  return view((await records(db).findOne({ ownerId })) ?? defaultPreferences);
}

export async function savePreferences(
  db: Db,
  ownerId: string,
  input: PreferencePatch,
) {
  const { expectedRevision, timezone, defaultVoicePreset } = input;
  if (timezone !== undefined && !validTimezone(timezone))
    throw new HttpError(
      422,
      "INVALID_TIMEZONE",
      "Enter an IANA timezone such as Asia/Kolkata or UTC.",
    );
  if (defaultVoicePreset !== undefined && defaultVoicePreset !== voicePreset.id)
    throw new HttpError(
      422,
      "VOICE_UNAVAILABLE",
      "Choose an available default voice.",
    );
  const fields = {
    ...(timezone !== undefined && { timezone }),
    ...(defaultVoicePreset !== undefined && { defaultVoicePreset }),
  };
  if (expectedRevision === 0) {
    const row = {
      ...base("pref", ownerId, new Date()),
      ...defaultPreferences,
      ...fields,
      revision: 1,
    };
    try {
      await records(db).insertOne(row);
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000)
        throw conflict();
      throw error;
    }
    return view(row);
  }
  const row = await records(db).findOneAndUpdate(
    { ownerId, revision: expectedRevision },
    { $set: fields, $currentDate: { updatedAt: true }, $inc: { revision: 1 } },
    { returnDocument: "after" },
  );
  if (!row) throw conflict();
  return view(row);
}
