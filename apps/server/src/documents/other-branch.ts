import type { CompanyModel, ModelDocument } from "@c4visual/model";
import type { ModelService } from "../model/model-service.ts";
import type { Histories } from "./histories.ts";
import type { RefHistory } from "./history.ts";
import { documentIn, elementOf, type VersionNames } from "./standing.ts";

// The same document on two branches, through the version both left from.

export interface BranchDependencies {
  readonly models: Pick<ModelService, "readCompiled">;
  readonly histories: Histories;
}

/**
 * The same document on another branch: `then` as it was in `base`, where the two left each other, and `now` as it is in
 * `other`. A document that is new here has a counterpart only when the other branch has a new one of that key too.
 */
export async function across(
  { models, histories }: BranchDependencies,
  key: string,
  head: string,
  base: string,
  other: string,
): Promise<{ then: ModelDocument | undefined; now: ModelDocument | undefined }> {
  const [here, there] = await Promise.all([histories.at(head), histories.at(other)]);
  const [ownModel, baseModel, otherModel] = await Promise.all(
    [head, base, other].map(async (at) => (await models.readCompiled(at)).result.model),
  );
  const sides = { here, there, base, ownModel, baseModel, otherModel } as Sides;
  const work = () => counterparts(key, sides);
  await there.settle(work);
  return here.settle(work);
}

/** Two branches that left each other in `base`: each with its model. */
export interface Sides {
  readonly here: RefHistory;
  readonly there: RefHistory;
  readonly base: string;
  readonly ownModel: CompanyModel;
  readonly baseModel: CompanyModel;
  readonly otherModel: CompanyModel;
}

/** What {@link across} finds, from versions that are read already. */
export function counterparts(
  key: string,
  sides: Sides,
): { then: ModelDocument | undefined; now: ModelDocument | undefined } {
  const { there, base, baseModel, otherModel } = sides;
  const then = formerly(key, sides);
  if (then !== undefined)
    return { then, now: documentIn(otherModel, there.laterKeys(then.key, base)) };
  const known = elementOf(baseModel, key);
  return { then, now: known === undefined ? documentIn(otherModel, [key]) : undefined };
}

/** The document `key` of a version as it was in `base`, an older one of the same history. */
export function formerly(
  key: string,
  { here, base, ownModel, baseModel }: Pick<Sides, "here" | "base" | "ownModel" | "baseModel">,
): ModelDocument | undefined {
  return documentIn(
    baseModel,
    // A name whose element has another one here belongs to that one.
    here
      .earlierKeys(key, base)
      .flatMap(({ name, instead }) =>
        instead.some((one) => elementOf(ownModel, one) !== undefined) ? [] : [name],
      ),
  );
}

/**
 * The names and commits of a proposal's version as it will be once merged: what its own history contains, and what the
 * branch it is for has got since they left each other in `base`.
 */
export function namesInProposal(here: RefHistory, there: RefHistory, base: string): VersionNames {
  return {
    contains: (commit) => here.contains(commit) || there.contains(commit),
    reaches: (commit, other) => here.reaches(commit, other) || there.reaches(commit, other),
    laterKeys: (key, commit) => {
      if (here.contains(commit)) return here.laterKeys(key, commit);
      const names = [...there.laterKeys(key, commit)].flatMap((name) =>
        there.earlierKeys(name, base).map((earlier) => earlier.name),
      );
      return new Set(names.flatMap((name) => [...here.laterKeys(name, base)]));
    },
  };
}
