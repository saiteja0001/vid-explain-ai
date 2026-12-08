import "server-only";
import type { PlanningConfig } from "../projects/providers.ts";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { type Idea, type Issue, type Plan, validatePlan } from "./contracts.ts";
import { planRequirements, runStoryboardPlanner } from "./planner.ts";

const revisionPromptVersion = "storyboard-revision-v1";
const instructions = [
  "Revise the pinned source storyboard according to the revision instruction. Return the complete storyboard.",
  "Keep scene count, IDs, and order, and preserve the audience, language, and voice preset.",
  "When a sceneId is supplied, edit only that scene and preserve every other scene and all storyboard metadata, including sources.",
  "In a repair, correct the listed validation issues and respect the same pinned source and scope.",
  planRequirements,
].join("\n");
const requestSchema = z.strictObject({
  instruction: z
    .string()
    .trim()
    .refine((text) => {
      const length = [...text].length;
      return length >= 1 && length <= 4_000;
    }),
  sceneId: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,49}$/)
    .optional(),
});
const editableMetadata = ["title", "learningObjective", "sources"] as const;

function scopeIssues(source: Plan, candidate: Plan, sceneId?: string): Issue[] {
  const issues: Issue[] = [];
  const ids = source.scenes.map(({ id }) => id);
  if (
    !isDeepStrictEqual(
      ids,
      candidate.scenes.map(({ id }) => id),
    )
  )
    issues.push({ path: "scenes", code: "REVISION_SCENE_SEQUENCE" });
  for (const field of [
    "schemaVersion",
    "audience",
    "language",
    "voicePreset",
  ] as const) {
    if (source[field] !== candidate[field])
      issues.push({ path: field, code: "REVISION_PINNED_METADATA" });
  }
  if (sceneId) {
    for (const field of editableMetadata) {
      if (!isDeepStrictEqual(source[field], candidate[field]))
        issues.push({ path: field, code: "REVISION_OUTSIDE_SCOPE" });
    }
    source.scenes.forEach((scene, index) => {
      if (
        scene.id !== sceneId &&
        !isDeepStrictEqual(scene, candidate.scenes[index])
      )
        issues.push({
          path: `scenes.${index}`,
          code: "REVISION_OUTSIDE_SCOPE",
        });
    });
  }
  return issues;
}

export async function reviseStoryboard(
  config: PlanningConfig,
  {
    source,
    idea,
    sourceFresh,
    request,
    deadline,
  }: {
    source: Plan;
    idea: Idea;
    sourceFresh: boolean;
    request: { instruction: string; sceneId?: string };
    deadline: Date;
  },
) {
  if (!sourceFresh)
    return { state: "failed" as const, errorCode: "SOURCE_CHANGED" };
  const input = requestSchema.safeParse(request);
  if (!input.success)
    return { state: "failed" as const, errorCode: "INVALID_REVISION" };
  const savedIdea = { ...idea };
  const checked = validatePlan(source, savedIdea);
  if (!checked.plan)
    return {
      state: "failed" as const,
      errorCode: "INVALID_STORYBOARD_SOURCE",
      issues: checked.issues,
    };

  const pinned = checked.plan;
  const { sceneId } = input.data;
  if (sceneId && !pinned.scenes.some((scene) => scene.id === sceneId))
    return { state: "failed" as const, errorCode: "INVALID_SCENE" };

  const result = await runStoryboardPlanner(config, savedIdea, {
    deadline,
    instructions,
    input: { sourceStoryboard: pinned, revision: input.data },
    validateCandidate: (candidate) => scopeIssues(pinned, candidate, sceneId),
  });
  if (result.state !== "completed") return result;
  const plan = result.plan;
  const changedSceneIds = pinned.scenes
    .filter((scene, index) => !isDeepStrictEqual(scene, plan.scenes[index]))
    .map(({ id }) => id);
  return {
    ...result,
    estimatedDurationSeconds: (result.wordCount * 60) / 150,
    changedSceneIds,
    changedMetadataFields: editableMetadata.filter(
      (field) => !isDeepStrictEqual(pinned[field], plan[field]),
    ),
    plannerConfig: {
      provider: result.provider,
      model: result.model,
      promptVersion: revisionPromptVersion,
    },
    requiresApproval: true as const,
  };
}
