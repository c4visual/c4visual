import type { KnowledgePictureAnswer } from "@c4visual/api-contract";

/** What a job may do: hand something to the server. It learns of no address, credential or other job. */
export interface JobContext {
  /** The number of the first batch to send; the ones before are stored already. */
  readonly next: number;
  /** Sends a picture and answers its address, or why there is none. One that was sent before is not sent again. */
  picture(bytes: Uint8Array): Promise<KnowledgePictureAnswer>;
  /** Sends the next batch. */
  batch(batch: object): Promise<void>;
  /** Aborted when the job is not this run's any more, or the container stops. */
  readonly signal: AbortSignal;
}
