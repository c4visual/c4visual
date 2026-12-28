import { createHash } from "node:crypto";
import { isProvenance, type Process } from "@c4visual/model";

// The content fingerprint of a process (ADR-0044): what a comment remembers of the process it was
// written on, so the analysis can say „Prozess seither geändert“ without compiling the old commit.
// It covers the declaration (everything but where it stands in its file and its own key and id,
// so moving lines or renaming it is no change) and the text of its BPMN file. The review status
// (`review_status`, ADR-0046) and who answers for the process (`business_owner`, #727) are left out: stating them changes no remark's subject.

/**
 * `value` with every provenance left out (where a declaration stands, never a property named
 * `provenance`, #441) and object keys sorted: a stable JSON text.
 */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([key, entry]) => !isProvenance(key, entry) && entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * The fingerprint of `process` with the text of its BPMN file (`null`: none, or not readable): a
 * SHA-256 in hex. Equal for the same declaration and drawing, whatever the process's key.
 */
export function processFingerprint(process: Process, bpmn: string | null): string {
  const { key: _key, id: _id, ...content } = process;
  const { review_status: _status, business_owner: _owner, ...properties } = content.properties;
  return digest({ ...content, properties }, bpmn);
}

/**
 * As {@link processFingerprint} made it until release 0.6.2, with who answers for the process. A comment of that time on a process that names somebody would
 * read as „seither geändert“ otherwise, although nothing has changed.
 */
export function formerFingerprint(process: Process, bpmn: string | null): string {
  const { key: _key, id: _id, ...content } = process;
  const { review_status: _status, ...properties } = content.properties;
  return digest({ ...content, properties }, bpmn);
}

const digest = (content: object, bpmn: string | null) =>
  createHash("sha256")
    .update(stableJson(content))
    .update("\n")
    .update(bpmn ?? "")
    .digest("hex");
