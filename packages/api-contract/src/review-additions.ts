import type { DiffValue } from "@c4visual/model";
import { z } from "zod";
import { ElementKeySchema } from "./primitives";

/** Bounds apply only to the appended snapshot carrier, not the existing semantic diff. */
export const MAX_REVIEW_ADDED_ELEMENTS = 100;
export const MAX_REVIEW_ADDED_FIELDS = 64;
export const MAX_REVIEW_ADDED_FIELD_JSON = 8_192;
export const MAX_REVIEW_ADDED_JSON = 131_072;
const MAX_VALUE_NODES = 256;

function boundedValue(value: unknown, depth = 0, budget = { nodes: MAX_VALUE_NODES }): boolean {
  if (depth > 8 || --budget.nodes < 0) return false;
  if (typeof value === "string") return value.length <= MAX_REVIEW_ADDED_FIELD_JSON;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return true;
  if (Array.isArray(value)) {
    return (
      value.length <= MAX_VALUE_NODES &&
      value.every((item) => boundedValue(item, depth + 1, budget))
    );
  }
  if (typeof value !== "object" || value === null) return false;
  const entries = Object.entries(value);
  if (entries.length > MAX_VALUE_NODES) return false;
  return entries.every(([key, item]) => {
    // An authored property named provenance is still ordinary data. Actual source metadata is not.
    if (
      key === "provenance" &&
      typeof item === "object" &&
      item !== null &&
      "file" in item &&
      "range" in item
    )
      return false;
    return key.length <= 256 && boundedValue(item, depth + 1, budget);
  });
}

/** A model-owned JSON value, bounded without copying the model's type vocabulary into zod. */
const SnapshotValue = z.custom<DiffValue>(
  (value) => boundedValue(value),
  "Expected bounded provenance-free model data",
);

/** One present field (empty collections omitted) of a new element; paths follow the semantic diff's field paths. */
export const ReviewAddedField = z
  .strictObject({
    path: z.array(z.string().min(1).max(256)).min(1).max(8),
    value: SnapshotValue,
  })
  .refine(
    (field) => JSON.stringify(field).length <= MAX_REVIEW_ADDED_FIELD_JSON,
    "Snapshot field is too large",
  );
export type ReviewAddedField = z.infer<typeof ReviewAddedField>;

export const ReviewAddedElement = z.strictObject({
  key: ElementKeySchema,
  fields: z.array(ReviewAddedField).max(MAX_REVIEW_ADDED_FIELDS),
  /** At least one field was omitted because it exceeded a bound. Never imply a full snapshot. */
  truncated: z.boolean(),
});
export type ReviewAddedElement = z.infer<typeof ReviewAddedElement>;

export const ReviewAddedElements = z
  .strictObject({
    items: z.array(ReviewAddedElement).max(MAX_REVIEW_ADDED_ELEMENTS),
    /** At least one added element has no snapshot because the carrier reached a bound. */
    truncated: z.boolean(),
  })
  .refine(
    (value) => JSON.stringify(value).length <= MAX_REVIEW_ADDED_JSON,
    "Added-element snapshots are too large",
  );
export type ReviewAddedElements = z.infer<typeof ReviewAddedElements>;
