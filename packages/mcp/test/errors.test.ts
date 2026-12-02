import { describe, expect, test } from "vitest";
import { changeProblemText } from "../src/change-problems";
import { McpToolError, renderMcpMessage } from "../src/errors";
import { connect, exampleContext } from "./helpers";

// Tool errors are user-facing texts (invariant 9): their code stays,
// their message comes from ui:mcp.errors in the ctx locale, like the successful results.
describe("tool error messages", () => {
  test("follow the ctx locale; the code stays the same", async () => {
    const answers = [];
    for (const locale of ["de", "en"] as const) {
      const session = await connect(exampleContext({ locale }));
      answers.push(await session.call("get_file", { path: "departments/einkauf/fehlt.c4v" }));
      answers.push(await session.call("get_element", { key: "erp", ref: "scenario/fehlt" }));
      await session.close();
    }
    expect(answers.map((answer) => answer.json.error.message)).toEqual([
      "Die Ref „main“ hat keine Workspace-Datei „departments/einkauf/fehlt.c4v“. list_files nennt die Pfade.",
      "Unbekannte Ref „scenario/fehlt“. list_refs nennt die Refs.",
      'Ref "main" has no workspace file "departments/einkauf/fehlt.c4v". Call list_files for the paths.',
      'Unknown ref "scenario/fehlt". Call list_refs for the refs.',
    ]);
    expect(answers.map((answer) => answer.json.error.code)).toEqual([
      "not_found",
      "unknown_ref",
      "not_found",
      "unknown_ref",
    ]);
  });

  test("a denied call and a failing host answer in German as well", async () => {
    const denied = await connect(exampleContext({ locale: "de", allow: () => false }));
    const forbidden = await denied.call("get_element", { key: "erp" });
    await denied.close();
    const failing = await connect({
      ...exampleContext({ locale: "de" }),
      listRefs: () => Promise.reject(new Error("secret host detail")),
    });
    const internal = await failing.call("list_refs");
    await failing.close();
    expect(forbidden.json.error).toEqual({
      code: "forbidden",
      message: "Sie dürfen get_element nicht auf der Ref „main“ aufrufen.",
    });
    expect(internal.json.error).toEqual({
      code: "internal_error",
      message: "Das Werkzeug ist unerwartet fehlgeschlagen; Details stehen im Server-Log.",
    });
  });
});

describe("renderMcpMessage", () => {
  test("quotes list items in the locale's quotation marks and picks the plural form", () => {
    const one = { key: "baseRequired", count: 1, params: { paths: ["a.c4v"] } } as const;
    const two = { key: "baseRequired", count: 2, params: { paths: ["a.c4v", "b.c4v"] } } as const;
    expect(renderMcpMessage(one, "en")).toContain('`base`: "a.c4v"; nothing');
    expect(renderMcpMessage(one, "en")).toContain("when you read it,");
    expect(renderMcpMessage(two, "en")).toContain('`base`: "a.c4v", "b.c4v"; nothing');
    expect(renderMcpMessage(two, "en")).toContain("when you read them,");
    expect(renderMcpMessage(one, "de")).toMatch(/^Wer eine bestehende Datei .*: „a\.c4v“;/);
    expect(renderMcpMessage(two, "de")).toMatch(/^Wer bestehende Dateien .*: „a\.c4v“, „b\.c4v“;/);
    expect(renderMcpMessage({ key: "compileErrors", count: 3 }, "de")).toMatch(
      /^Die Änderung bringt 3 neue Fehler;/,
    );
  });

  test("McpToolError keeps the message key and an English message for logs", () => {
    const error = new McpToolError("unknown_ref", { key: "unknownRef", params: { ref: "x" } });
    expect(error.text).toEqual({ key: "unknownRef", params: { ref: "x" } });
    expect(error.message).toBe('Unknown ref "x". Call list_refs for the refs.');
  });
});

describe("changeProblemText", () => {
  test("names a refused change set by its details, never its English message", () => {
    expect(
      changeProblemText({
        code: "invalid_changes",
        details: { reason: "not-unicode", path: "catalog/x.c4v" },
      }),
    ).toEqual({ key: "change.notUnicode", params: { path: "catalog/x.c4v" } });
    expect(
      changeProblemText({
        code: "payload_too_large",
        details: { limit: "maxBytes", maxBytes: 5_000_000, maxFiles: 50 },
      }),
    ).toEqual({ key: "changeTooLarge.maxBytes", params: { maxBytes: 5_000_000 } });
    expect(changeProblemText({ code: "payload_too_large" })).toEqual({
      key: "changeTooLarge.other",
    });
    expect(
      changeProblemText({ code: "invalid_changes", details: { reason: "no-changes" } }),
    ).toEqual({ key: "noChanges" });
    expect(
      changeProblemText({ code: "invalid_changes", details: { reason: "up-to-date" } }),
    ).toBeUndefined();
    expect(changeProblemText({ code: "forbidden" })).toBeUndefined();
  });
});
