import { z } from "zod";
import { HttpError } from "../http.ts";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const overrideSchema = z.strictObject({
  sceneId: z.string().regex(/^[a-z][a-z0-9-]{0,49}$/),
  speechFingerprint: hash,
  sourceStart: z.int().min(0).max(1400),
  sourceEnd: z.int().min(1).max(1400),
  displayText: z
    .string()
    .max(400)
    .transform((text) => text.replace(/[\r\n\t]/gu, " ").trim())
    .pipe(
      z
        .string()
        .min(1)
        .max(200)
        .refine((text) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)),
    ),
});
export const overridesSchema = z.array(overrideSchema).max(100);
export const captionRevisionSchema = z.strictObject({
  version: z.literal(1),
  rendererVersion: z.literal("plan-v2-2"),
  parentVideoId: z.string().regex(/^vid_[a-f0-9]{32}$/),
  speechSourceJobId: z.string().regex(/^job_[a-f0-9]{32}$/),
  overrides: overridesSchema,
});
export type CaptionOverride = z.infer<typeof overrideSchema>;
export type CaptionRevision = z.infer<typeof captionRevisionSchema>;
export type CaptionGroup = CaptionOverride & {
  start: number;
  end: number;
  originalText: string;
};
export type CaptionReview = {
  sourceVideoId: string;
  renderSpecHash: string;
  fps: number;
  groups: CaptionGroup[];
};

export const captionKey = ({
  sceneId,
  speechFingerprint,
  sourceStart,
  sourceEnd,
}: CaptionOverride) =>
  `${sceneId}/${speechFingerprint}/${sourceStart}/${sourceEnd}`;
const comparable = (text: string) =>
  text.trim().toLowerCase().replace(/\s+/gu, " ");

export function validateOverrides(
  groups: CaptionGroup[],
  overrides: CaptionOverride[],
) {
  const pending = new Map<string, CaptionOverride>();
  for (const override of overrides) {
    const key = captionKey(override);
    if (pending.has(key)) throw invalidSpan();
    pending.set(key, override);
  }
  const canonical: CaptionOverride[] = [];
  for (const group of groups) {
    const key = captionKey(group);
    const override = pending.get(key);
    if (!override) continue;
    pending.delete(key);
    if (comparable(group.originalText) !== comparable(override.displayText))
      throw new HttpError(
        422,
        "CAPTION_MEANING_CHANGE",
        "Change narration in the storyboard. Caption edits can change capitalization and spacing.",
      );
    if (group.originalText !== override.displayText)
      canonical.push({
        sceneId: group.sceneId,
        speechFingerprint: group.speechFingerprint,
        sourceStart: group.sourceStart,
        sourceEnd: group.sourceEnd,
        displayText: override.displayText,
      });
  }
  if (pending.size) throw invalidSpan();
  return canonical;
}

function invalidSpan() {
  return new HttpError(
    422,
    "INVALID_SPAN",
    "Use each saved caption group at most once. Reload the captions if they changed.",
  );
}

export const revisionIdentity = (revision: CaptionRevision) => [
  revision.version,
  revision.rendererVersion,
  revision.parentVideoId,
  revision.speechSourceJobId,
  revision.overrides.map(
    ({ sceneId, speechFingerprint, sourceStart, sourceEnd, displayText }) => [
      sceneId,
      speechFingerprint,
      sourceStart,
      sourceEnd,
      displayText,
    ],
  ),
];
