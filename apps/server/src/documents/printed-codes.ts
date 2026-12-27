import type { ModelDocument } from "@c4visual/model";
import type { ModelService } from "../model/model-service.ts";
import type { Histories } from "./histories.ts";
import { across } from "./other-branch.ts";
import { documentIn } from "./standing.ts";

// What the code printed on a document opens today (#559).

export interface PrintedCodeDependencies {
  readonly models: Pick<
    ModelService,
    "resolve" | "archivedScenarioHead" | "mergeBase" | "readCompiled"
  >;
  readonly histories: Histories;
}

/**
 * The documents a printed key leads to today (#559), on `main` and in the scenario it was printed from: under
 * the key itself, else under what the app renamed it to since. A key printed from a scenario means the scenario's
 * document, and `main`'s is that one's counterpart: a key can stand for two documents while a scenario is open.
 * An archived scenario has no document to open, but still tells what it renamed.
 */
export async function locateDocument(
  { models, histories }: PrintedCodeDependencies,
  key: string,
  scenario: string | undefined,
): Promise<{ main: ModelDocument | undefined; scenario: ModelDocument | undefined }> {
  const [main, open] = await Promise.all([
    models.resolve("main"),
    scenario === undefined ? null : models.resolve(`scenario/${scenario}`),
  ]);
  const find = async (head: string) => {
    const itself = await documentAmong(models, head, [key]);
    if (itself !== undefined) return itself;
    const history = await histories.at(head);
    return documentAmong(models, head, await history.settle(() => history.keysSince(key)));
  };
  const side =
    open ?? (scenario === undefined ? null : await models.archivedScenarioHead(scenario));
  const there = side === null ? undefined : await find(side);
  const shown = open === null ? undefined : there;
  if (main === null) return { main: undefined, scenario: shown };
  const base = side === null || there === undefined ? null : await models.mergeBase(main, side);
  if (side === null || there === undefined || base === null) {
    return { main: await find(main), scenario: shown };
  }
  const { now } = await across({ models, histories }, there.key, side, base, main);
  // The scenario is gone and never came to main: its own new document is none, main's of that key may be.
  return { main: now ?? (open === null ? await find(main) : undefined), scenario: shown };
}

/** The first of `keys` that is a document in the version `commit`. */
async function documentAmong(
  models: Pick<ModelService, "readCompiled">,
  commit: string,
  keys: Iterable<string>,
): Promise<ModelDocument | undefined> {
  const { model } = (await models.readCompiled(commit)).result;
  return documentIn(model, keys);
}
