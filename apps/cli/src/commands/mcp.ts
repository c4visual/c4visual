import { format } from "node:util";
import { createMcpServer } from "@c4visual/mcp";
import { WORKSPACE_CONFIG_FILE } from "@c4visual/workspace";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Command } from "../context";
import { EXIT_CODES } from "../errors";
import { gitMcpContext } from "../git-mcp-context";
import { type CliIo, writeLines } from "../io";
import { workspaceLocale } from "../locale";
import { folderMcpContext } from "../mcp-context";
import { messagesFor } from "../messages";
import { resolveArgument } from "../paths";
import { VERSION } from "../version";
import { openRepository, readCommitFiles, readWorkspace } from "../workspace";

/**
 * `c4visual mcp [folder] [--ref <rev>] [--lang de|en]`: serves the MCP read tools of
 * `@c4visual/mcp` over stdio for a local folder (`folderMcpContext`), or with `--ref` for the git
 * repository in it (`gitMcpContext`: every managed ref, `<rev>` the default ref; a folder inside a
 * clone is read from that folder of each commit's tree). No sign-in, every
 * tool allowed. stdout carries only JSON-RPC; the start message and tool failures go to stderr.
 * Resolves with exit code 0 when the client closes stdin.
 */
export const mcp: Command = async (dir, options, context) => {
  const { io } = context;
  const root = resolveArgument(io.cwd, dir);
  // Fail before connecting if the folder, the repository or its default ref cannot be read (exit
  // code 2).
  const { ref } = options;
  const git =
    ref === undefined ? undefined : { ref, repository: await openRepository(root, context.show) };
  const files =
    git === undefined
      ? (await readWorkspace(root, context.show)).files
      : (await readCommitFiles(git.repository, git.ref, context.show)).files;
  const defaultLocale = workspaceLocale(files.get(WORKSPACE_CONFIG_FILE));
  const locale = options.lang ?? defaultLocale ?? context.fallbackLocale;
  context.locale = locale;
  const messages = messagesFor(locale);
  const log = (line: string) => writeLines(io.stderr, [line]).catch(() => undefined);

  const onError = (error: unknown, tool: string) =>
    void log(messages.text("cli.mcp.toolFailed", { tool, reason: describe(error) }));
  const server = createMcpServer(
    git === undefined
      ? folderMcpContext({ root, locale, onError })
      : gitMcpContext({
          workspace: git.repository.workspace,
          folder: git.repository.folder,
          defaultRef: git.ref,
          locale,
          onError,
        }),
    { version: VERSION },
  );
  const transport = new StdioServerTransport(io.stdin, io.stdout);
  const closed = new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
    io.stdin.once("end", () => resolve());
  });

  keepConsoleOffStdout(io);
  await server.connect(transport);
  await log(
    git === undefined
      ? messages.text("cli.mcp.started", { path: context.show(root) })
      : git.repository.folder === ""
        ? messages.text("cli.mcp.startedRef", { path: context.show(root), ref: git.ref })
        : messages.text("cli.mcp.startedRefFolder", {
            path: context.show(git.repository.path),
            folder: git.repository.folder,
            ref: git.ref,
          }),
  );
  await closed;
  await server.close();
  return EXIT_CODES.ok;
};

/**
 * In the real process, routes `console.log/info/debug` to stderr: anything a dependency logs on
 * stdout would corrupt the JSON-RPC stream.
 */
function keepConsoleOffStdout(io: CliIo): void {
  if (io.stdout !== process.stdout) return;
  const toStderr = (...args: unknown[]) => {
    io.stderr.write(`${format(...args)}\n`);
  };
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
