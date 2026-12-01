import { z } from "zod";
import { countSceneWords, phraseIndex } from "./narration.ts";

const id = z.string().regex(/^[a-z][a-z0-9-]{0,49}$/);
const text = (max: number, min = 1) => z.string().min(min).max(max);
const labels = z.strictObject({ labels: z.array(text(30)).min(1).max(4) });
const side = z.strictObject({
  heading: text(18),
  points: z.array(text(26)).min(1).max(3),
});
const visual = z.discriminatedUnion("component", [
  z.strictObject({
    component: z.literal("title"),
    version: z.literal(1),
    data: labels,
  }),
  z.strictObject({
    component: z.literal("takeaway"),
    version: z.literal(1),
    data: labels,
  }),
  z.strictObject({
    component: z.literal("flow"),
    version: z.literal(1),
    data: z.strictObject({
      steps: z
        .array(z.strictObject({ id, label: text(30) }))
        .min(2)
        .max(4),
      edges: z
        .array(z.strictObject({ id, from: id, to: id }))
        .min(1)
        .max(6),
    }),
  }),
  z.strictObject({
    component: z.literal("comparison"),
    version: z.literal(1),
    data: z.strictObject({ left: side, right: side }),
  }),
]);

const phrase = { phrase: text(150), occurrence: z.int().min(1).max(20) };
const scene = z.strictObject({
  id,
  title: text(65),
  kicker: text(35, 0),
  narration: text(1_400, 20),
  pronunciation: z
    .array(z.strictObject({ ...phrase, spokenAs: text(150) }))
    .max(20),
  visual,
  events: z
    .array(
      z.strictObject({
        id,
        targetId: id,
        action: z.enum(["reveal", "emphasize", "connect", "compare"]),
        cue: z.strictObject({
          ...phrase,
          offsetMs: z.int().min(-500).max(500),
        }),
        durationMs: z.int().min(0).max(3_000),
      }),
    )
    .max(20),
  sourceIds: z.array(id).max(20),
});

export const planSchema = z.strictObject({
  schemaVersion: z.literal(2),
  title: text(100),
  audience: text(200, 0),
  learningObjective: text(500),
  language: z.literal("en"),
  voicePreset: z.literal("daniel-test"),
  sources: z
    .array(
      z.strictObject({
        id,
        kind: z.enum(["provided_notes", "illustrative"]),
        text: text(20_000),
      }),
    )
    .max(20),
  scenes: z.array(scene).min(3).max(10),
});

export const wirePlanSchema = planSchema.extend({
  scenes: z
    .array(
      scene.extend({
        visual: z.strictObject({
          component: z.enum(["title", "takeaway", "flow", "comparison"]),
          version: z.literal(1),
          dataJson: text(4096),
        }),
      }),
    )
    .min(3)
    .max(10),
});

const draftLabels = z.strictObject({
  labels: z.array(text(30, 0)).min(1).max(4),
});
const draftSide = side.extend({
  heading: text(18, 0),
  points: z.array(text(26, 0)).min(1).max(3),
});
const draftVisual = z.discriminatedUnion("component", [
  visual.options[0].extend({ data: draftLabels }),
  visual.options[1].extend({ data: draftLabels }),
  visual.options[2].extend({
    data: visual.options[2].shape.data.extend({
      steps: z
        .array(z.strictObject({ id, label: text(30, 0) }))
        .min(2)
        .max(4),
    }),
  }),
  visual.options[3].extend({
    data: z.strictObject({ left: draftSide, right: draftSide }),
  }),
]);
export const editablePlanSchema = planSchema.extend({
  title: text(100, 0),
  learningObjective: text(500, 0),
  scenes: z
    .array(
      scene.extend({
        title: text(65, 0),
        narration: text(1_400, 0),
        visual: draftVisual,
      }),
    )
    .min(3)
    .max(10),
});

export type Plan = z.infer<typeof planSchema>;
export type Idea = {
  topic: string;
  audience: string;
  notes: string;
  voicePreset: string;
};
export type Issue = { path: string; code: string };

const distinct = (values: string[]) => new Set(values).size === values.length;

function validEvents(visual: Plan["scenes"][number]["visual"]) {
  const targets = new Map<string, string[]>();
  if (visual.component === "flow") {
    for (const { id } of visual.data.steps)
      targets.set(id, ["reveal", "emphasize"]);
    for (const { id } of visual.data.edges)
      targets.set(id, ["reveal", "emphasize", "connect"]);
  } else if (visual.component === "comparison") {
    for (const side of ["left", "right"])
      targets.set(side, ["reveal", "emphasize", "compare"]);
  } else {
    visual.data.labels.forEach((_, index) => {
      targets.set(`label-${index + 1}`, ["reveal", "emphasize"]);
    });
  }
  return targets;
}

export function validatePlan(input: unknown, idea: Idea) {
  const parsed = planSchema.safeParse(input);
  const issues: Issue[] = [];
  const add = (path: string, code: string) => {
    if (issues.length < 30) issues.push({ path, code });
  };
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 30))
      add(issue.path.join("."), `SHAPE_${issue.code.toUpperCase()}`);
    return { issues };
  }

  const plan = parsed.data;
  if (plan.voicePreset !== idea.voicePreset)
    add("voicePreset", "VOICE_MISMATCH");
  if (!plan.title.trim() || !plan.learningObjective.trim())
    add("", "MISSING_PLAN_TEXT");
  const sourceIds = plan.sources.map(({ id }) => id);
  if (!distinct(sourceIds)) add("sources", "DUPLICATE_ID");
  if (!distinct(plan.scenes.map(({ id }) => id))) add("scenes", "DUPLICATE_ID");
  if (plan.sources.reduce((size, { text }) => size + text.length, 0) > 20_000)
    add("sources", "SOURCE_LENGTH");
  plan.sources.forEach((source, index) => {
    if (
      !source.text.trim() ||
      (source.kind === "provided_notes" && !idea.notes.includes(source.text))
    )
      add(`sources.${index}.text`, "SOURCE_TEXT");
  });

  let wordCount = 0;
  plan.scenes.forEach((scene, index) => {
    const path = `scenes.${index}`;
    if (!scene.title.trim() || scene.narration.trim().length < 20)
      add(path, "MISSING_SCENE_TEXT");
    if (
      !distinct(scene.sourceIds) ||
      scene.sourceIds.some((id) => !sourceIds.includes(id))
    )
      add(`${path}.sourceIds`, "SOURCE_REFERENCE");
    if (scene.visual.component === "flow") {
      const { steps, edges } = scene.visual.data;
      const stepIds = steps.map(({ id }) => id);
      if (
        !distinct([...stepIds, ...edges.map(({ id }) => id)]) ||
        edges.some(
          ({ from, to }) =>
            !stepIds.includes(from) || !stepIds.includes(to) || from === to,
        )
      )
        add(`${path}.visual.data`, "FLOW_REFERENCE");
    }
    const targets = validEvents(scene.visual);
    if (!distinct(scene.events.map(({ id }) => id)))
      add(`${path}.events`, "DUPLICATE_ID");
    scene.events.forEach((event, index) => {
      const eventPath = `${path}.events.${index}`;
      if (!targets.get(event.targetId)?.includes(event.action))
        add(eventPath, "EVENT_TARGET_ACTION");
      if (
        !event.cue.phrase.trim() ||
        phraseIndex(scene.narration, event.cue) < 0
      )
        add(eventPath, "CUE_NOT_FOUND");
    });
    wordCount += countSceneWords(scene, (field, code) =>
      add(`${path}.${field}`, code),
    );
  });
  if (wordCount < 150 || wordCount > 225) add("scenes", "NARRATION_WORD_COUNT");
  return issues.length ? { issues } : { plan, wordCount, issues };
}
