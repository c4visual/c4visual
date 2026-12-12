import { type OrderedValueStream, stageTarget } from "@c4visual/model";

/** One stage's target as the tools answer it: empty lists left out. */
export interface StageTargetOutput {
  readonly stage: string;
  readonly expectsCategories?: string[];
  readonly expectsSystems?: string[];
  readonly avoidsCategories?: string[];
  readonly avoidsSystems?: string[];
  readonly guidelines?: string[];
}

/**
 * The targets of a value stream's stages (spec 1.4), in stage order: each stage that has an
 * effective `expects`, `avoids` or guideline (`stageTarget`). Empty when the stream states none.
 */
export function stageTargetsOf(stream: OrderedValueStream): StageTargetOutput[] {
  return stream.stages.flatMap((stage) => {
    const target = stageTarget(stream.valueStream, stage);
    const lists = {
      expectsCategories: target.expectsCategories,
      expectsSystems: target.expectsSystems,
      avoidsCategories: target.avoidsCategories,
      avoidsSystems: target.avoidsSystems,
      guidelines: target.guidelines,
    };
    const present = Object.entries(lists).filter(([, list]) => list.length > 0);
    return present.length === 0
      ? []
      : [
          {
            stage: stage.key,
            ...Object.fromEntries(present.map(([name, list]) => [name, [...list]])),
          },
        ];
  });
}
