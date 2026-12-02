import { z } from "zod";
import { voicePreset } from "../projects/voice.ts";

export const defaultPreferences = {
  revision: 0,
  timezone: "Asia/Kolkata",
  defaultVoicePreset: voicePreset.id,
};
export const preferencePatch = z
  .strictObject({
    expectedRevision: z.int().min(0).max(2_147_483_646),
    timezone: z.string().trim().min(1).max(100).optional(),
    defaultVoicePreset: z.string().min(1).max(64).optional(),
  })
  .refine(
    (input) =>
      input.timezone !== undefined || input.defaultVoicePreset !== undefined,
  );
export type PreferencePatch = z.infer<typeof preferencePatch>;
export type Preferences = {
  revision: number;
  timezone: string;
  defaultVoicePreset: string;
};

export function validTimezone(timezone: string) {
  if (
    timezone !== "UTC" &&
    !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+$/.test(timezone)
  )
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}
