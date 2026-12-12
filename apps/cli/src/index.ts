/**
 * The c4visual command line: validate, build, init and serve MCP for a local workspace folder or
 * (`--ref`) a git repository, and diff two revisions of a git repository.
 */

export {
  COMMAND_OPTIONS,
  COMMANDS,
  type CommandLine,
  type CommandName,
  type CommandOptions,
  parseCommandLine,
} from "./args";
export { run } from "./cli";
export type { AssessJson } from "./commands/assess";
export type { BuildJson } from "./commands/build";
export type { ValidationJson } from "./commands/compile-folder";
export type { DiffJson, DiffSideJson } from "./commands/diff";
export type { InitJson } from "./commands/init";
export { CliError, EXIT_CODES, type ExitCode } from "./errors";
export { type GitMcpContextOptions, gitMcpContext } from "./git-mcp-context";
export { type CliIo, processIo } from "./io";
export { FOLDER_REF, type FolderMcpContextOptions, folderMcpContext } from "./mcp-context";
export { type DiagnosticCounts, type DiagnosticJson, renderMessage } from "./report";
export { VERSION } from "./version";
