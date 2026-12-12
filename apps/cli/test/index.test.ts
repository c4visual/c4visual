import * as cli from "@c4visual/cli";
import { expect, test } from "vitest";

test("the package index exports exactly the public runtime API", () => {
  expect(Object.keys(cli).sort()).toEqual([
    "COMMANDS",
    "COMMAND_OPTIONS",
    "CliError",
    "EXIT_CODES",
    "FOLDER_REF",
    "VERSION",
    "folderMcpContext",
    "gitMcpContext",
    "parseCommandLine",
    "processIo",
    "renderMessage",
    "run",
  ]);
  expect(cli.EXIT_CODES).toEqual({ ok: 0, errors: 1, failure: 2 });
  expect(cli.COMMANDS).toEqual([
    "validate",
    "build",
    "assess",
    "export",
    "diff",
    "import",
    "init",
    "mcp",
  ]);
});
