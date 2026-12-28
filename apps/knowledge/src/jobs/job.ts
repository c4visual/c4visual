import type { Readable } from "node:stream";
import type { KnowledgePictureAnswer } from "@c4visual/api-contract";

/** What a job may do: hand something to the server. It learns of no address, credential or other job. */
export interface JobContext {
  /** The number of the first batch to send; the ones before are stored already. */
  readonly next: number;
  /** The file that passes through, once. It fails when it breaks off. */
  input(): Promise<Readable>;
  /** Sends a picture and answers its address, or why there is none. One that was sent before is not sent again. */
  picture(bytes: Uint8Array): Promise<KnowledgePictureAnswer>;
  /**
   * Sends the next batch. Only batches and pictures count as progress, and a run without any for 10 minutes loses the job. So
   * a job that reads slowly sends what it has every 5 minutes, however little that is.
   */
  batch(batch: object): Promise<void>;
  /** What the server says is to be done next, for a kind whose steps it knows. */
  nextStep(): Promise<unknown>;
  /** Aborted when the job is not this run's any more, or the container stops. */
  readonly signal: AbortSignal;
}
