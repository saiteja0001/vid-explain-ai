import type { Document } from "mongodb";
import type { z } from "zod";

export function bsonSchema(
  input: z.core.JSONSchema.JSONSchema | boolean,
): Document {
  if (typeof input === "boolean") throw new Error("Unsupported JSON schema.");
  const {
    type,
    properties,
    items,
    anyOf,
    oneOf,
    const: value,
    ...schema
  } = input;
  const bounds = Object.fromEntries(
    Object.entries(schema).filter(([key]) =>
      [
        "minItems",
        "maxItems",
        "minLength",
        "maxLength",
        "minimum",
        "maximum",
        "pattern",
        "required",
        "additionalProperties",
        "enum",
      ].includes(key),
    ),
  );
  return {
    ...bounds,
    ...(type && {
      bsonType: type === "integer" || Number.isInteger(value) ? "int" : type,
    }),
    ...(value !== undefined && { enum: [value] }),
    ...(properties && {
      properties: Object.fromEntries(
        Object.entries(properties).map(([key, value]) => [
          key,
          bsonSchema(value),
        ]),
      ),
    }),
    ...(items && !Array.isArray(items) && { items: bsonSchema(items) }),
    ...(anyOf && { anyOf: anyOf.map(bsonSchema) }),
    ...(oneOf && { oneOf: oneOf.map(bsonSchema) }),
  };
}
