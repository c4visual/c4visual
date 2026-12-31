import { z } from "zod";

/**
 * The request header that names one save of a `once` route (`RouteDescriptor.once`): a UUID the client makes up per
 * click. The same id again does not save again, it gets the answer of the first run (#939). A header and no field of the
 * body: an older server ignores it, and refuses a field it does not know. Without the header, or with another value than
 * a UUID, the route answers as it always did.
 */
export const REPEAT_HEADER = "idempotency-key";

/**
 * `details` of the 409 `conflict` to the same id again when the save came in and its answer was too large to keep (#1022): no refusal, the client knows that
 * it does not know the answer. A client that does not look at it takes it for a refusal, as it always did.
 */
export const AnsweredDetails = z.object({ reason: z.literal("answered") });

export type AnsweredDetails = z.infer<typeof AnsweredDetails>;

export const RepeatParams = z.strictObject({ id: z.uuid() });

/**
 * Answer of `requestOutcome`: the save still runs, or it ended with this status and body, a success as the save's own
 * route answers it or an `ApiError`. The client checks the body against that route's schema.
 */
export const RequestOutcome = z.discriminatedUnion("state", [
  z.object({ state: z.literal("running") }),
  z.object({
    state: z.literal("ended"),
    status: z.number().int().min(200).max(599),
    /** Left out by a save that answers without one (204), or whose answer was too large to keep. */
    body: z.unknown().optional(),
  }),
]);

export type RequestOutcome = z.infer<typeof RequestOutcome>;
