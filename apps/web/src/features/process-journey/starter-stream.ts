/**
 * The starter value stream on the empty process map (#234, ADR-0043: Order-to-Cash is a starter,
 * not built in), pure: who is offered it and the one operation that adds it. The operation goes
 * through the guided forms' write path (`use-edit.ts`: preview, then `commitEdits` or an
 * operation proposal), so the server plans, checks and authorizes it as any other edit (ADR-0021,
 * ADR-0022: `addValueStream` is a catalog operation for Experts and admins).
 */
import { type Audience, hasRole, refKind, type UserRole } from "@c4visual/api-contract";
import type { AddValueStream, StarterValueStream } from "@c4visual/model";
import { showsEditEntries } from "../../preferences/audience";
import { type EditSubmitModes, editSubmitModes } from "../edit/submit";

/**
 * The submit modes of "Order-to-Cash als Vorlage übernehmen", or `undefined` where it is not
 * offered: Experts and admins only (the operation is a catalog one), in Key-User and Expert mode,
 * on `main`, a scenario or a proposal ref. A presentation rule; the server decides (invariant 8).
 */
export function starterStreamModes(input: {
  readonly role: UserRole | null | undefined;
  readonly ref: string;
  readonly audience: Audience;
}): EditSubmitModes | undefined {
  if (!showsEditEntries(input.audience)) return undefined;
  if (input.role === null || input.role === undefined || !hasRole(input.role, "expert"))
    return undefined;
  const kind = refKind(input.ref);
  if (kind !== "main" && kind !== "scenario" && kind !== "proposal") return undefined;
  return editSubmitModes(input.role, input.ref);
}

/** The operation that adds the starter value stream with its stages, in their order. */
export function starterStreamOperation(stream: StarterValueStream): AddValueStream {
  return {
    op: "addValueStream",
    id: stream.id,
    name: stream.name,
    stages: stream.stages.map((stage) => ({ id: stage.id, name: stage.name })),
  };
}
