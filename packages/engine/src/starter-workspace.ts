import { stringLiteral } from "@c4visual/dsl";
import { type FileSet, suggestId } from "@c4visual/model";
import { WORKSPACE_CONFIG_FILE } from "./classify";
import { SUPPORTED_DSL_VERSIONS } from "./workspace-config";

/** The catalog file a starter workspace declares its company in (the example's name). */
export const STARTER_ORGANIZATION_FILE = "catalog/organization.c4v";

export interface StarterWorkspaceInput {
  /** The company's display name; its id is suggested from it (`suggestId`, prefix `company`). */
  readonly company: string;
  /** `defaultLocale` of `c4visual.json`: the workspace language (ADR-0011). */
  readonly locale: string;
  /** One line above the company, written as a `//` comment; none when absent. */
  readonly comment?: string;
}

/**
 * The two files every workspace needs before anything else compiles: `c4visual.json`
 * with the supported `dslVersion` (else C4V-FILE-005) and the one `company`
 * (else C4V-ORG-002) in `catalog/organization.c4v`, in path order. What the first spreadsheet
 * import of an empty install lays under its rows, so that its departments, sites and systems have
 * a workspace to go to. Pure: the same input gives the same files, which compile without a
 * diagnostic.
 */
export function starterWorkspace(input: StarterWorkspaceInput): FileSet {
  const id = suggestId(input.company, new Set(), "company");
  const comment = input.comment?.replaceAll(/\s+/gu, " ").trim();
  const organization = [
    ...(comment === undefined || comment === "" ? [] : [`// ${comment}`, ""]),
    `company ${id} ${stringLiteral(input.company)} {`,
    "}",
    "",
  ].join("\n");
  const config = { dslVersion: SUPPORTED_DSL_VERSIONS[0], defaultLocale: input.locale };
  return new Map([
    [STARTER_ORGANIZATION_FILE, organization],
    [WORKSPACE_CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`],
  ]);
}
