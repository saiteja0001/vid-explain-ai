import { z } from "zod";
import { bsonSchema } from "../db/bson-schema.ts";
import type { CollectionDefinition } from "../db/foundation-schema.ts";
import { record } from "../db/foundation-schema.ts";
import { editablePlanSchema } from "../storyboards/contracts.ts";

const ownerId = { bsonType: "string", minLength: 1 };
const reference = (prefix: string) => ({
  bsonType: "string",
  pattern: `^${prefix}_[A-Za-z0-9_-]{16,64}$`,
});
const projectId = reference("prj");
const conversationId = reference("cnv");
const revision = { bsonType: "int", minimum: 1 };
const counter = { bsonType: "long", minimum: 1 };
const hash = { bsonType: "string", pattern: "^[0-9a-f]{64}$" };
const flagNames = [
  "drafts",
  "ready",
  "scheduled",
  "published",
  "needsAttention",
];

const project = record(
  {
    _id: projectId,
    ownerId,
    title: { bsonType: "string", minLength: 1, maxLength: 100 },
    revision,
    draftRevision: revision,
    contentRevision: counter,
    conversationId,
    currentStoryboardId: reference("stb"),
    latestReadyVideoId: reference("vid"),
    selectedVideoId: reference("vid"),
    activeJobId: reference("job"),
    deletedAt: { bsonType: ["null", "date"] },
    flags: {
      bsonType: "object",
      additionalProperties: false,
      required: flagNames,
      properties: Object.fromEntries(
        flagNames.map((name) => [name, { bsonType: "bool" }]),
      ),
    },
  },
  [
    "currentStoryboardId",
    "latestReadyVideoId",
    "selectedVideoId",
    "activeJobId",
  ],
);

const projectOrder = {
  ownerId: 1,
  deletedAt: 1,
  updatedAt: -1,
  _id: -1,
} as const;
export const blankDraftCollection: CollectionDefinition = {
  name: "drafts",
  validator: record({
    ownerId,
    projectId,
    revision: { bsonType: "int", enum: [1] },
    topic: { enum: [""] },
    audience: { enum: [""] },
    notes: { enum: [""] },
    voicePreset: { bsonType: "string", minLength: 1, maxLength: 64 },
    editablePlan: { bsonType: "null" },
    planStale: { enum: [false] },
    canonicalizationVersion: { bsonType: "int", enum: [1] },
    contentHash: hash,
    validationIssues: { bsonType: "array", maxItems: 0 },
  }),
  indexes: [
    {
      name: "draft_owner_project",
      key: { ownerId: 1, projectId: 1 },
      unique: true,
    },
  ],
};

export const projectCollections: CollectionDefinition[] = [
  {
    name: "projects",
    validator: project,
    indexes: [
      { name: "project_list", key: projectOrder },
      ...flagNames.map((flag) => ({
        name: `project_flag_${flag}`,
        key: {
          ownerId: 1,
          deletedAt: 1,
          [`flags.${flag}`]: 1,
          updatedAt: -1,
          _id: -1,
        } as const,
      })),
    ],
  },
  blankDraftCollection,
  {
    name: "conversations",
    validator: record({
      _id: conversationId,
      ownerId,
      projectId,
      kind: { enum: ["project"] },
      nextSequence: counter,
    }),
    indexes: [
      {
        name: "conversation_project",
        key: { ownerId: 1, projectId: 1, kind: 1 },
        unique: true,
      },
    ],
  },
  {
    name: "projectCommands",
    validator: record(
      {
        ownerId,
        projectId,
        method: { enum: ["POST", "DELETE"] },
        path: { bsonType: "string", maxLength: 128 },
        keyHash: hash,
        requestHash: hash,
        acceptedStatus: { bsonType: "int", enum: [201, 204] },
        snapshot: project.$jsonSchema,
      },
      ["snapshot"],
    ),
    indexes: [
      {
        name: "project_command_key",
        key: { ownerId: 1, method: 1, path: 1, keyHash: 1 },
        unique: true,
      },
      { name: "project_command_parent", key: { ownerId: 1, projectId: 1 } },
    ],
  },
];

export const ideaDraftCollection: CollectionDefinition = {
  ...blankDraftCollection,
  validator: {
    $jsonSchema: {
      ...blankDraftCollection.validator.$jsonSchema,
      properties: {
        ...blankDraftCollection.validator.$jsonSchema.properties,
        revision,
        topic: { bsonType: "string", maxLength: 2_000 },
        audience: { bsonType: "string", maxLength: 200 },
        notes: { bsonType: "string", maxLength: 20_000 },
      },
    },
  },
};

export const editableDraftCollection: CollectionDefinition = {
  ...ideaDraftCollection,
  validator: {
    $jsonSchema: {
      ...ideaDraftCollection.validator.$jsonSchema,
      properties: {
        ...ideaDraftCollection.validator.$jsonSchema.properties,
        editablePlan: {
          anyOf: [
            { bsonType: "null" },
            bsonSchema(z.toJSONSchema(editablePlanSchema)),
          ],
        },
        sourceStoryboardId: {
          bsonType: ["null", "string"],
          pattern: "^stb_[0-9a-f]{32}$",
        },
        planStale: { bsonType: "bool" },
      },
    },
  },
};

export const storyboardApplyCollection: CollectionDefinition = {
  name: "storyboardApplyCommands",
  validator: record({
    ownerId,
    projectId,
    keyHash: hash,
    requestHash: hash,
    snapshot: editableDraftCollection.validator.$jsonSchema,
    conversationId,
  }),
  indexes: [
    {
      name: "storyboard_apply_key",
      key: { ownerId: 1, projectId: 1, keyHash: 1 },
      unique: true,
    },
  ],
};

export const ideaSuggestionCollection: CollectionDefinition = {
  name: "ideaSuggestions",
  validator: record({
    _id: reference("igs"),
    ownerId,
    projectId,
    sequence: counter,
    keyHash: hash,
    requestHash: hash,
    sourceDraftRevision: revision,
    model: { bsonType: "string", minLength: 1, maxLength: 100 },
    state: { enum: ["running", "completed", "failed", "unknown"] },
    deadline: { bsonType: "date" },
    errorCode: { bsonType: ["string", "null"] },
    suggestions: {
      bsonType: "array",
      maxItems: 5,
      items: {
        bsonType: "object",
        required: ["topic", "angle"],
        additionalProperties: false,
        properties: {
          topic: { bsonType: "string", minLength: 1, maxLength: 200 },
          angle: { bsonType: "string", minLength: 1, maxLength: 500 },
        },
      },
    },
  }),
  indexes: [
    {
      name: "idea_suggestion_key",
      key: { ownerId: 1, projectId: 1, keyHash: 1 },
      unique: true,
    },
    {
      name: "idea_suggestion_latest",
      key: { ownerId: 1, projectId: 1, sequence: -1 },
      unique: true,
    },
  ],
};
