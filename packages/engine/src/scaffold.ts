import { stringLiteral } from "@c4visual/dsl";
import { type FileSet, type StarterValueStream, transliterate } from "@c4visual/model";
import { WORKSPACE_CONFIG_FILE } from "./classify";
import { compile } from "./compile";
import { STARTER_ORGANIZATION_FILE } from "./starter-workspace";
import { SUPPORTED_DSL_VERSIONS } from "./workspace-config";

// The scaffold of a new workspace (from `apps/cli/src/scaffold.ts`): what `c4visual init`
// writes and what "Eigenes Unternehmen anlegen" on the empty landscape commits as the first
// commit of `main`. The comment texts come from the caller (`ui:scaffold.template.*` of
// `packages/i18n`), so the engine stays free of i18n.

/** The department every new workspace starts with (it owns the catalog). */
const FIRST_DEPARTMENT = { id: "it", name: "IT" } as const;

/** A DSL identifier by convention (spec §2): ASCII `lower_snake_case`. */
const SNAKE_CASE = /^[a-z][a-z0-9_]*$/;

/**
 * The DSL identifier for a display name, with the model's `transliterate` (as `suggestId`):
 * umlauts and letters such as `ø`, `ł`, `æ` written in ASCII (`Müller` → `mueller`, `Ørsted` →
 * `orsted`), accents dropped, compatibility forms such as ligatures and full-width letters
 * unfolded first (`ﬁ` → `fi`), everything else but letters and digits turned into `_`. NFKC also
 * composes, so a decomposed name (`u` and a combining diaeresis) gives the id of the composed one
 * (`Müller` → `mueller` both ways). The model's `transliterate` is to unfold and compose itself
 * (PR #130, which tests that `suggestId` and this agree on the same raw names); until then the
 * spreadsheet import gives such names other ids (`ﬁnanz` → `nanz`).
 * `undefined` when nothing usable is left (or it would start with a digit).
 */
export function identifierOf(name: string): string | undefined {
  const id = transliterate(name.normalize("NFKC"))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return SNAKE_CASE.test(id) ? id : undefined;
}

/** The `//` comments of the scaffold's files, in the workspace language. */
export interface ScaffoldTexts {
  /** Above the company in `catalog/organization.c4v`. */
  readonly organization: string;
  /** Above the commented example system in `catalog/systems.c4v`. */
  readonly systems: string;
  /** Above the first department. */
  readonly department: string;
  /** Above the value streams in `catalog/value-streams.c4v` (with `ScaffoldInput.valueStream`). */
  readonly valueStreams?: string;
}

/** Where the scaffold writes the starter value stream (`ScaffoldInput.valueStream`). */
export const SCAFFOLD_VALUE_STREAMS_FILE = "catalog/value-streams.c4v";

export interface ScaffoldInput {
  /** The company's display name; its identifier is `identifierOf(company)`. */
  readonly company: string;
  /** `defaultLocale` of `c4visual.json`: the workspace language (ADR-0011). */
  readonly locale: string;
  readonly texts: ScaffoldTexts;
  /**
   * The name whose identifier stands in when the company's has none or does not compile (a
   * reserved keyword such as `system`): the CLI's default name ("Mein Unternehmen"); its
   * identifier, else `company_name`.
   */
  readonly fallbackName: string;
  /**
   * The starter value stream (`starterValueStream` of `packages/model`, #234): written to
   * `catalog/value-streams.c4v` when given, so the process map has its stream from the start.
   */
  readonly valueStream?: StarterValueStream;
}

/**
 * The files of a new workspace, in path order: `c4visual.json` (`defaultLocale` = `locale`), the
 * company in `catalog/organization.c4v`, a commented example in `catalog/systems.c4v`, the
 * starter value stream in `catalog/value-streams.c4v` when `valueStream` is given, and the IT
 * department. Comments are `texts`.
 *
 * The scaffold compiles without any diagnostic. If the company identifier derived from `company`
 * does not (a reserved keyword such as `system`), the fallback identifier is used instead.
 * Deterministic: the same input gives the same files.
 */
export async function scaffoldFiles(input: ScaffoldInput): Promise<FileSet> {
  const fallbackId = identifierOf(input.fallbackName) ?? "company_name";
  const candidates = [...new Set([identifierOf(input.company) ?? fallbackId, fallbackId])];
  for (const id of candidates) {
    const files = scaffold(id, input);
    const result = await compile(files);
    if (!result.diagnostics.some((diagnostic) => diagnostic.severity === "error")) return files;
  }
  throw new Error(`The scaffold for ${JSON.stringify(input.company)} does not compile`);
}

function scaffold(companyId: string, input: ScaffoldInput): FileSet {
  const comment = (text: string) => `// ${text.replaceAll(/\s+/gu, " ").trim()}`;
  const lines = (...items: readonly string[]) => `${items.join("\n")}\n`;
  const department = FIRST_DEPARTMENT;
  const config = { dslVersion: SUPPORTED_DSL_VERSIONS[0], defaultLocale: input.locale };
  const stream = input.valueStream;
  const valueStreams: [string, string][] =
    stream === undefined
      ? []
      : [
          [
            SCAFFOLD_VALUE_STREAMS_FILE,
            lines(
              ...(input.texts.valueStreams === undefined
                ? []
                : [comment(input.texts.valueStreams), ""]),
              `valueStream ${stream.id} ${stringLiteral(stream.name)} {`,
              ...stream.stages.map((stage) => `  stage ${stage.id} ${stringLiteral(stage.name)}`),
              "}",
            ),
          ],
        ];
  return new Map([
    [WORKSPACE_CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`],
    [
      STARTER_ORGANIZATION_FILE,
      lines(
        comment(input.texts.organization),
        "",
        `company ${companyId} ${stringLiteral(input.company)} {`,
        "}",
      ),
    ],
    [
      "catalog/systems.c4v",
      lines(
        comment(input.texts.systems),
        "//",
        '// system erp "ERP" {',
        "//   category erp",
        `//   owner ${department.id}`,
        "// }",
      ),
    ],
    ...valueStreams,
    [
      `departments/${department.id}/${department.id}.c4v`,
      lines(
        comment(input.texts.department),
        "",
        `department ${department.id} ${stringLiteral(department.name)} {`,
        "}",
      ),
    ],
  ]);
}
