/**
 * The starter value stream (ADR-0043: Order-to-Cash is a starter, not built in; #234): the
 * common order-to-cash flow of a manufacturer as a one-click start that each company then
 * adapts, as the starter capability map. Its ids are fixed ASCII (spec §2), the display names come
 * from `packages/i18n` (`import.template.starter.valueStream`), German in a German workspace.
 * Once added it is an ordinary `valueStream` in `catalog/value-streams.c4v`: stages are renamed,
 * added, removed and reordered there, and further value streams added beside it.
 */
export const STARTER_VALUE_STREAM = {
  id: "order_to_cash",
  stages: [
    "anfrage",
    "angebot",
    "auftrag",
    "planung",
    "fertigung",
    "versand",
    "faktura",
    "zahlung",
  ],
} as const;

/** A stage id of the starter value stream. */
export type StarterStageId = (typeof STARTER_VALUE_STREAM.stages)[number];

/** The starter value stream with its display names: what a scaffold or an operation writes. */
export interface StarterValueStream {
  readonly id: string;
  readonly name: string;
  readonly stages: readonly { readonly id: string; readonly name: string }[];
}

/**
 * The starter value stream named by `names`: `names.name` for the stream, `names.stage[id]` for
 * each stage (a missing name falls back to the id).
 */
export function starterValueStream(names: {
  readonly name: string;
  readonly stage: Readonly<Partial<Record<StarterStageId, string>>>;
}): StarterValueStream {
  return {
    id: STARTER_VALUE_STREAM.id,
    name: names.name,
    stages: STARTER_VALUE_STREAM.stages.map((id) => ({ id, name: names.stage[id] ?? id })),
  };
}
