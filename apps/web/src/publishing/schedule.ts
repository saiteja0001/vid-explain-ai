import { HttpError } from "../http.ts";
import { validTimezone } from "../preferences/contracts.ts";
import type { ScheduleInput, ScheduleView } from "./contracts.ts";

export type StoredSchedule = Required<ScheduleInput> & { utc: Date };
const hour = 3_600_000;
export const minimumLeadMs = 5 * 60_000;

export function scheduleChoices(localTime: string, timezone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localTime)) return null;
  const wallTime = Date.parse(`${localTime}:00Z`);
  if (
    !Number.isFinite(wallTime) ||
    new Date(wallTime).toISOString().slice(0, 16) !== localTime
  )
    return null;
  if (!validTimezone(timezone)) return null;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    });
  } catch {
    return null;
  }

  const offsets = new Set<string>();
  // Sample both sides of a transition, then check each candidate against the requested wall time.
  for (let h = -36; h <= 36; h += 6) {
    const name = formatter
      .formatToParts(wallTime + h * hour)
      .find((part) => part.type === "timeZoneName")?.value;
    if (name === "GMT") offsets.add("+00:00");
    else if (name && /^GMT[+-]\d{2}:\d{2}$/.test(name))
      offsets.add(name.slice(3));
  }
  const choices: StoredSchedule[] = [];
  for (const utcOffset of offsets) {
    const utc = new Date(`${localTime}:00${utcOffset}`);
    const parts = Object.fromEntries(
      formatter.formatToParts(utc).map(({ type, value }) => [type, value]),
    );
    if (
      `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}` ===
      localTime
    )
      choices.push({ localTime, timezone, utcOffset, utc });
  }
  return choices.sort((a, b) => a.utc.getTime() - b.utc.getTime());
}

export function validateSchedule(
  input: ScheduleInput,
  now: Date,
): StoredSchedule {
  const choices = scheduleChoices(input.localTime, input.timezone);
  if (!choices)
    throw new HttpError(
      422,
      "INVALID_LOCAL_TIME",
      "Enter a valid date, local time, and IANA timezone.",
    );
  if (choices.length === 0)
    throw new HttpError(
      422,
      "INVALID_LOCAL_TIME",
      "This local time does not exist in that timezone. Choose a different time.",
    );
  const selected = choices.find(
    ({ utcOffset }) => utcOffset === input.utcOffset,
  );
  if (!selected)
    throw new HttpError(
      422,
      choices.length > 1 ? "AMBIGUOUS_LOCAL_TIME" : "INVALID_UTC_OFFSET",
      `Choose a valid UTC offset for this time (${choices.map((item) => item.utcOffset).join(", ")}).`,
    );
  if (selected.utc.getTime() - now.getTime() < minimumLeadMs)
    throw new HttpError(
      422,
      "INVALID_SCHEDULE",
      "Choose a time at least five minutes from now.",
    );
  return selected;
}

export function scheduleView(schedule: StoredSchedule): ScheduleView {
  return { ...schedule, utc: schedule.utc.toISOString() };
}
