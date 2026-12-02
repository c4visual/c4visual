// The client's URI converters: `file:///<root>/<path>` ↔ `c4visual:/<path>` for
// drive letters (`c%3A`, either case), paths with spaces and umlauts, and UNC shares; every other
// URI passes through. `vscode` is test/vscode-stub.ts (vscode-uri, VS Code's own Uri).
import { workspaceDocumentUri } from "@c4visual/dsl";
import { describe, expect, test } from "vitest";
import * as vscode from "vscode";
import { checkoutPath, uriConverters } from "../src/uri-converters";

const DRIVE_ROOT = "file:///c%3A/Users/Anna%20Weber/Firma%20Repo";
const UNC_ROOT = "file://fileserver/share/Architektur%20Repo";

/** The server's URI of a workspace path, as `@c4visual/dsl` writes it. */
const serverUri = (path: string) => workspaceDocumentUri(path).toString();

describe("URI converters", () => {
  test("map a file under a drive-letter root to c4visual:/ and back", () => {
    const root = vscode.Uri.parse(DRIVE_ROOT);
    const { code2Protocol, protocol2Code } = uriConverters(root);
    const file = `${DRIVE_ROOT}/catalog/systems.c4v`;

    expect(code2Protocol(vscode.Uri.parse(file))).toBe("c4visual:/catalog/systems.c4v");
    expect(code2Protocol(vscode.Uri.parse(file))).toBe(serverUri("catalog/systems.c4v"));
    expect(protocol2Code("c4visual:/catalog/systems.c4v").toString()).toBe(file);
  });

  test("encode spaces and umlauts in the path as dsl does, and decode them back", () => {
    const root = vscode.Uri.parse(DRIVE_ROOT);
    const { code2Protocol, protocol2Code } = uriConverters(root);
    const path = "departments/qualität und test/processes/prüfung 2.bpmn";
    const file = vscode.Uri.joinPath(root, ...path.split("/"));

    expect(file.toString()).toBe(
      `${DRIVE_ROOT}/departments/qualit%C3%A4t%20und%20test/processes/pr%C3%BCfung%202.bpmn`,
    );
    const converted = code2Protocol(file);
    expect(converted).toBe(serverUri(path));
    expect(converted).toBe(
      "c4visual:/departments/qualit%C3%A4t%20und%20test/processes/pr%C3%BCfung%202.bpmn",
    );
    expect(protocol2Code(converted).toString()).toBe(file.toString());
    expect(checkoutPath(root, file)).toBe(path);
  });

  test("match the drive letter in either case, as Uri.file and a parsed c%3A write it", () => {
    // `Uri.file("C:\…")` keeps `/C:/…` as its path; a parsed `file:///c%3A/…` has `/c:/…`.
    const upper = vscode.Uri.from({ scheme: "file", path: "/C:/Users/Anna Weber/Firma Repo" });
    const lower = vscode.Uri.parse(DRIVE_ROOT);
    expect(upper.toString()).toBe(DRIVE_ROOT);

    for (const [root, document] of [
      [upper, vscode.Uri.parse(`${DRIVE_ROOT}/catalog/systems.c4v`)],
      [
        lower,
        vscode.Uri.from({
          scheme: "file",
          path: "/C:/Users/Anna Weber/Firma Repo/catalog/systems.c4v",
        }),
      ],
    ] as const) {
      const { code2Protocol, protocol2Code } = uriConverters(root);
      expect(code2Protocol(document)).toBe("c4visual:/catalog/systems.c4v");
      expect(protocol2Code("c4visual:/catalog/systems.c4v").toString()).toBe(
        `${DRIVE_ROOT}/catalog/systems.c4v`,
      );
    }
  });

  test("map files on a UNC share, keeping the server as the authority", () => {
    const root = vscode.Uri.parse(UNC_ROOT);
    expect(root.authority).toBe("fileserver");
    const { code2Protocol, protocol2Code } = uriConverters(root);
    const file = `${UNC_ROOT}/departments/vertrieb/vertrieb.c4v`;

    expect(code2Protocol(vscode.Uri.parse(file))).toBe(
      "c4visual:/departments/vertrieb/vertrieb.c4v",
    );
    // Host names are case-insensitive.
    expect(
      code2Protocol(vscode.Uri.parse("file://FileServer/share/Architektur%20Repo/catalog/ot.c4v")),
    ).toBe("c4visual:/catalog/ot.c4v");
    const back = protocol2Code("c4visual:/departments/vertrieb/vertrieb.c4v");
    expect(back.authority).toBe("fileserver");
    expect(back.toString()).toBe(file);
    // The same share on another server is another folder.
    const other = vscode.Uri.parse("file://otherserver/share/Architektur%20Repo/catalog/ot.c4v");
    expect(code2Protocol(other)).toBe(other.toString());
  });

  test("pass through every URI outside the root, the root itself and other schemes", () => {
    const root = vscode.Uri.parse(DRIVE_ROOT);
    const { code2Protocol, protocol2Code } = uriConverters(root);
    for (const outside of [
      // A sibling whose name starts with the root's.
      "file:///c%3A/Users/Anna%20Weber/Firma%20Repo2/catalog/systems.c4v",
      "file:///c%3A/Users/Anna%20Weber/notes.c4v",
      "file:///d%3A/Users/Anna%20Weber/Firma%20Repo/catalog/systems.c4v",
      DRIVE_ROOT,
      `${DRIVE_ROOT}/`,
      "untitled:Untitled-1",
      `vscode-notebook-cell:${DRIVE_ROOT.slice("file:".length)}/x.c4v`,
    ]) {
      const uri = vscode.Uri.parse(outside);
      expect(code2Protocol(uri), outside).toBe(uri.toString());
    }
    const other = `${DRIVE_ROOT}/README.md`;
    expect(protocol2Code(other).toString()).toBe(other);
  });

  test("pass a nested root's paths through in both directions", () => {
    const root = vscode.Uri.parse(DRIVE_ROOT);
    const nested = ["examples/zweite", "qualität und test"];
    const { code2Protocol, protocol2Code } = uriConverters(root, nested);
    for (const path of [
      "examples/zweite",
      "examples/zweite/c4visual.json",
      "examples/zweite/catalog/systems.c4v",
      "qualität und test/catalog/systems.c4v",
    ]) {
      const file = vscode.Uri.joinPath(root, ...path.split("/"));
      expect(checkoutPath(root, file, nested), path).toBeUndefined();
      expect(code2Protocol(file), path).toBe(file.toString());
      expect(protocol2Code(serverUri(path)).toString(), path).toBe(serverUri(path));
    }
    // Next to a nested root, and in a folder whose name only starts with its name.
    for (const path of ["examples/beside.c4v", "examples/zweite2/x.c4v", "qualität/x.c4v"]) {
      const file = vscode.Uri.joinPath(root, ...path.split("/"));
      expect(checkoutPath(root, file, nested), path).toBe(path);
      expect(code2Protocol(file), path).toBe(serverUri(path));
      expect(protocol2Code(serverUri(path)).toString(), path).toBe(file.toString());
    }
  });

  test("match the root's folders and a nested root in any case but on Linux", () => {
    const root = vscode.Uri.parse(DRIVE_ROOT);
    const file = vscode.Uri.parse(
      "file:///c%3A/users/ANNA%20WEBER/firma%20repo/Catalog/systems.c4v",
    );
    expect(checkoutPath(root, file, [], true)).toBe("Catalog/systems.c4v");
    expect(checkoutPath(root, file, [], false)).toBeUndefined();
    const nested = vscode.Uri.joinPath(root, "Examples", "Zweite", "x.c4v");
    expect(checkoutPath(root, nested, ["examples/zweite"], true)).toBeUndefined();
    expect(checkoutPath(root, nested, ["examples/zweite"], false)).toBe("Examples/Zweite/x.c4v");
    const { protocol2Code } = uriConverters(root, ["examples/zweite"], true);
    expect(protocol2Code(serverUri("Examples/Zweite/x.c4v")).toString()).toBe(
      serverUri("Examples/Zweite/x.c4v"),
    );
  });

  test("a root with a trailing slash maps the same", () => {
    const root = vscode.Uri.parse(`${DRIVE_ROOT}/`);
    const { code2Protocol, protocol2Code } = uriConverters(root);
    expect(code2Protocol(vscode.Uri.parse(`${DRIVE_ROOT}/c4visual.json`))).toBe(
      "c4visual:/c4visual.json",
    );
    expect(protocol2Code("c4visual:/c4visual.json").toString()).toBe(`${DRIVE_ROOT}/c4visual.json`);
  });
});
