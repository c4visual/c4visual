/**
 * A process's hand-offs (ADR-0043, spec 1.3) as get_element and get_process_journey return them:
 * its places on the value streams, its declared follow-ups and declined processes, its
 * predecessors and the hand-off hints the data flows suggest (C4V-VS-004). From
 * `processHandOffs` of `packages/model`, never recomputed.
 */
import type { ProcessHandOffs } from "@c4visual/model";
import { z } from "zod";
import * as out from "../tools/output";

export const HandOffsOutputSchema = z
  .strictObject({
    stages: z
      .array(z.strictObject({ valueStream: out.key, stage: out.key }))
      .describe("The process's place on each value stream, in the value streams' order."),
    followUps: out.keys.describe("Its declared follow-ups (`triggers`), in written order."),
    predecessors: out.keys.describe("Every process whose follow-ups name it, by key."),
    declined: out.keys
      .optional()
      .describe("Processes it says do not follow it (`notTriggers`), in written order."),
    hints: z
      .array(
        z.strictObject({
          process: out.key,
          data: out.keys.describe("The transaction data this process writes and `process` reads."),
        }),
      )
      .describe(
        "Hand-off hints (C4V-VS-004): processes on a common value stream that read data this one writes, neither declared nor declined as follow-ups, and with no step of one calling the other (`calls`, spec 1.5).",
      ),
  })
  .describe("The process's value-stream places and hand-offs (ADR-0043).");

export type HandOffsOutput = z.infer<typeof HandOffsOutputSchema>;

/** The hand-offs of one process as the tools return them. */
export function handOffsOutput(handOffs: ProcessHandOffs | undefined): HandOffsOutput {
  return {
    stages: (handOffs?.places ?? []).map((place) => ({
      valueStream: place.valueStream,
      stage: place.stage,
    })),
    followUps: [...(handOffs?.followUps ?? [])],
    predecessors: [...(handOffs?.predecessors ?? [])],
    ...((handOffs?.declined.length ?? 0) > 0 ? { declined: [...(handOffs?.declined ?? [])] } : {}),
    hints: (handOffs?.hints ?? []).map((hint) => ({ process: hint.process, data: [...hint.data] })),
  };
}
