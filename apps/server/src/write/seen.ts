import { mergeSeen } from "@c4visual/api-contract";
import { ApiProblem } from "../errors.ts";

export const changedMeanwhile = () =>
  new ApiProblem(
    "changed_meanwhile",
    "Somebody else has changed the same since it was looked at; nothing was written",
  );

/**
 * What a save writes against what the person saw (`mergeSeen`, #1047). Whoever calls it holds the lock on what is stored, and writes in the same transaction.
 *
 * @throws ApiProblem `changed_meanwhile` when somebody else has changed the same to something else
 */
export function valuesToStore<T extends object>(
  now: T,
  seen: T | undefined,
  said: T,
  together?: readonly (readonly (keyof T & string)[])[],
): T {
  const { stored, clashes } = mergeSeen(now, seen, said, together);
  if (clashes.length > 0) throw changedMeanwhile();
  return stored;
}
