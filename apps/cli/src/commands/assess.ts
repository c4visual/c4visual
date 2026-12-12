import type { Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  maturityDimensionPercent,
  maturityWeightPercent,
  type ValueStreamMaturity,
  valueStreamMaturities,
} from "@c4visual/model";
import type { Command } from "../context";
import { CliError, EXIT_CODES } from "../errors";
import { writeJson, writeLines } from "../io";
import type { Messages } from "../messages";
import { compileFolder, refLines } from "./compile-folder";

/** The `--json` document of `assess`. */
export interface AssessJson {
  /** Absolute OS path of the workspace folder (with `--ref`: the repository or folder in it). */
  readonly workspace: string;
  /** `--ref` as given. Absent for a folder. */
  readonly ref?: string;
  /** The full id of the commit `ref` resolved to. Absent for a folder. */
  readonly commit?: string;
  /** With `--ref` on a folder inside a clone: its path in the commit's tree. */
  readonly folder?: string;
  /** Language of the messages (the JSON itself carries keys and codes only). */
  readonly locale: Locale;
  /** One per value stream in their order, or the one `--stream` names. */
  readonly valueStreams: readonly ValueStreamMaturity[];
}

/**
 * `c4visual assess [folder] [--ref <rev>] [--stream <id>] [--json] [--lang de|en]` (#396): the
 * maturity of each value stream (1.0 to 10.0) with its dimensions, computed by fixed rules from
 * the compiled model (`valueStreamMaturities` of `packages/model`): the same commit gives the same
 * score. Not a check: exit code 0 also when the workspace has errors, 2 for a usage or IO failure
 * (an unknown `--stream` too).
 */
export const assess: Command = async (dir, options, context) => {
  const compiled = await compileFolder(dir, options, context);
  const { model } = compiled.result;
  const all = valueStreamMaturities(model, compiled.result);
  const wanted = options.stream;
  const key = wanted === undefined ? undefined : streamKey(wanted);
  const chosen = key === undefined ? all : all.filter((entry) => entry.valueStream === key);
  if (wanted !== undefined && chosen.length === 0) {
    throw new CliError("cli.assess.unknownStream", {
      stream: wanted,
      streams: all.map((entry) => entry.valueStream.slice("valueStream:".length)).join(", ") || "–",
    });
  }
  const { io } = context;
  if (options.json) {
    const { git } = compiled.workspace;
    const document: AssessJson = {
      workspace: compiled.workspace.root,
      ...(git === undefined ? {} : { ref: git.ref, commit: git.commit }),
      ...(git === undefined || git.folder === "" ? {} : { folder: git.folder }),
      locale: compiled.locale,
      valueStreams: chosen,
    };
    await writeJson(io.stdout, document);
    return EXIT_CODES.ok;
  }
  const read = refLines(compiled, context);
  await writeLines(io.stdout, [
    ...read,
    ...(chosen.length === 0
      ? [compiled.messages.text("cli.assess.none")]
      : chosen.flatMap((entry, index) => [
          ...(index === 0 ? [] : [""]),
          ...maturityLines(entry, model, compiled.messages),
        ])),
  ]);
  return EXIT_CODES.ok;
};

/** `--stream` as a key: an id (`maschinenauftrag`) or a key (`valueStream:maschinenauftrag`). */
function streamKey(value: string): string {
  return value.startsWith("valueStream:") ? value : `valueStream:${value}`;
}

/**
 * The lines of one value stream: its score, then one line per dimension with its share of the
 * weights present (the target fit's 15 beside the others' 100 when the stream states a target).
 */
export function maturityLines(
  maturity: ValueStreamMaturity,
  model: CompanyModel,
  messages: Messages,
): string[] {
  const stream = model.elements[maturity.valueStream]?.name ?? maturity.valueStream;
  if (!maturity.assessable) {
    return [messages.text(`cli.assess.notAssessable.${maturity.reason}`, { stream })];
  }
  const decimal = new Intl.NumberFormat(messages.locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return [
    messages.text("cli.assess.score", { stream, score: decimal.format(maturity.score) }),
    ...maturity.dimensions.map(
      (dimension) =>
        `  ${messages.text("cli.assess.dimension", {
          dimension: messages.ui(`explore.processMap.maturity.dimension.${dimension.dimension}`),
          percent: maturityDimensionPercent(dimension),
          weight: maturityWeightPercent(maturity.dimensions, dimension),
        })}`,
    ),
  ];
}
