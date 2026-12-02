// vscode-languageclient on minimatch 11 (Dependabot alert 3): the client asks for
// minimatch ^10, which has a denial of service through glob-pattern amplification below 11.0.1.
// pnpm-workspace.yaml overrides it to ^11.0.1, and patches/vscode-languageclient@11.0.0.patch
// replaces the client's two `makeRe()` checks, which minimatch 11 no longer has, with
// `set.length === 0` (minimatch 10's `makeRe()` was false exactly when `set` was empty). The
// client's real modules run here: Node's `require` loads them, and a resolve hook hands their
// `require("vscode")` test/vscode-cjs-stub.cjs.
import { readdirSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { URI } from "vscode-uri";

interface Hooks {
  deregister(): void;
}
type Resolve = (
  specifier: string,
  context: unknown,
  next: (specifier: string, context: unknown) => unknown,
) => unknown;
// Node 24's synchronous module hooks; @types/node follows the engine (Node 20) and has no types.
const { registerHooks } = nodeModule as unknown as {
  registerHooks(hooks: { resolve: Resolve }): Hooks;
};

const require = nodeModule.createRequire(import.meta.url);
const CLIENT = resolve(dirname(require.resolve("vscode-languageclient")), "../..");
const clientRequire = nodeModule.createRequire(join(CLIENT, "package.json"));
const STUB = pathToFileURL(fileURLToPath(new URL("./vscode-cjs-stub.cjs", import.meta.url))).href;

interface Minimatch {
  new (pattern: string, options?: object): { set: unknown[] };
  readonly prototype: Record<string, unknown>;
}
type Match = (pattern: string | { baseUri: string; pattern: string }, resource: URI) => boolean;
interface FileEvent {
  readonly files: readonly URI[];
}
interface FileOperationFeature {
  register(data: {
    id: string;
    registerOptions: { filters: { pattern: { glob: string } }[] };
  }): void;
  filter(event: FileEvent, prop: (uri: URI) => URI): Promise<FileEvent>;
}

let hooks: Hooks | undefined;
let matchGlobPattern: Match;
let DidCreateFilesFeature: new (client: object) => FileOperationFeature;

beforeAll(() => {
  hooks = registerHooks({
    resolve: (specifier, context, next) =>
      specifier === "vscode"
        ? { url: STUB, format: "commonjs", shortCircuit: true }
        : next(specifier, context),
  });
  ({ matchGlobPattern } = clientRequire("./lib/common/utils/globPattern.js") as {
    matchGlobPattern: Match;
  });
  ({ DidCreateFilesFeature } = clientRequire("./lib/common/fileOperations.js") as {
    DidCreateFilesFeature: typeof DidCreateFilesFeature;
  });
});

afterAll(() => hooks?.deregister());

/** Every `.js` file of the client's `lib/`, as text. */
function clientSources(dir = join(CLIENT, "lib")): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return clientSources(path);
    return entry.name.endsWith(".js") ? [readFileSync(path, "utf8")] : [];
  });
}

describe("vscode-languageclient's minimatch", () => {
  test("is 11.0.1 or later", () => {
    const { version } = clientRequire("minimatch/package.json") as { version: string };
    const [major = 0, minor = 0, patch = 0] = version
      .split(".")
      .map((part) => Number.parseInt(part, 10));
    expect(major * 1e6 + minor * 1e3 + patch, version).toBeGreaterThanOrEqual(11_000_001);
  });

  test("has every Minimatch method the client calls", () => {
    const { Minimatch } = clientRequire("minimatch") as { Minimatch: Minimatch };
    const called = new Set(
      clientSources().flatMap((source) =>
        [...source.matchAll(/\bmatcher\.(\w+)\(/gu)].map((m) => m[1]),
      ),
    );
    expect([...called].sort()).toEqual(["match"]);
    for (const method of called)
      expect(typeof Minimatch.prototype[method as string], method).toBe("function");
  });
});

describe("the client's glob matching on minimatch 11", () => {
  const roots = ["file:///c%3A/Users/Anna%20Weber/Firma%20Repo", "file:///home/architektur/repo"];

  test.each(roots)("matches a document selector pattern relative to %s", (root) => {
    const pattern = { baseUri: root, pattern: "catalog/*" };
    expect(matchGlobPattern(pattern, URI.parse(`${root}/catalog/systems.c4v`))).toBe(true);
    expect(matchGlobPattern(pattern, URI.parse(`${root}/catalog/erp/systems.c4v`))).toBe(false);
    expect(matchGlobPattern(pattern, URI.parse(`${root}/departments/systems.c4v`))).toBe(false);
    expect(
      matchGlobPattern({ baseUri: root, pattern: "**/*" }, URI.parse(`${root}/a/b/c.c4v`)),
    ).toBe(true);
  });

  test("an empty or comment pattern matches nothing instead of throwing", () => {
    const resource = URI.file("/home/architektur/repo/catalog/systems.c4v");
    expect(matchGlobPattern("", resource)).toBe(false);
    expect(matchGlobPattern("#catalog", resource)).toBe(false);
  });

  test("file operation filters keep the matching files and refuse an empty glob", async () => {
    const client = {
      code2ProtocolConverter: { asDidCreateFilesParams: (event: unknown) => event },
    };
    const feature = new DidCreateFilesFeature(client);
    feature.register({
      id: "c4v",
      registerOptions: { filters: [{ pattern: { glob: "**/*.c4v" } }] },
    });
    const files = [
      "catalog/systems.c4v",
      "catalog/notes.txt",
      "departments/vertrieb/roles.c4v",
    ].map((path) => URI.file(`/home/architektur/repo/${path}`));
    const filtered = await feature.filter({ files }, (uri) => uri);
    expect(filtered.files.map((uri) => uri.path)).toEqual([
      "/home/architektur/repo/catalog/systems.c4v",
      "/home/architektur/repo/departments/vertrieb/roles.c4v",
    ]);
    expect(() =>
      feature.register({ id: "empty", registerOptions: { filters: [{ pattern: { glob: "" } }] } }),
    ).toThrow("Invalid pattern !");
  });
});
