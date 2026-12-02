import { type ApplyOptions, applyOperations, compile, summarizeOperation } from "@c4visual/engine";
import type { FileSet, InterviewOperation } from "@c4visual/model";
import { describe, expect, test } from "vitest";

const PATH = "departments/d/notes.c4v";
const EXISTING = "departments/d/d.c4v";
const TEXT = 'department d { role helper "Helper" }';
const BASE: FileSet = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  [EXISTING, '// author comment\r\ndepartment d "D" {} // keep this'],
]);
const OPTIONS = { interview: { department: "org:d" as const } };
const write = (
  path = PATH,
  mode: "create" | "append" = "create",
  text = TEXT,
): InterviewOperation => ({ op: "writeDepartmentText", path, mode, text });
async function result(
  operations: readonly InterviewOperation[],
  files = BASE,
  options: ApplyOptions = OPTIONS,
) {
  return applyOperations(files, operations, options);
}
describe("bounded interview fallback", () => {
  test("creates a new own-department file, compiles it and keeps the source text in the operation", async () => {
    const operation = write();
    const before = structuredClone(operation);
    const applied = await result([operation]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.files.get(PATH)).toBe(TEXT);
    expect(applied.introduced.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(applied.result.model.elements["role:d.helper"]).toMatchObject({ name: "Helper" });
    expect(applied.summaries).toEqual([
      { op: "writeDepartmentText", params: { path: PATH, mode: "create", lines: 1 } },
    ]);
    expect(operation).toEqual(before);
    expect(applied.result).toStrictEqual(await compile(new Map([...BASE, ...applied.files])));
  });
  test("append preserves every existing byte, adds one separating newline and uses one EOF insertion", async () => {
    const applied = await result([write(EXISTING, "append")]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.files.get(EXISTING)).toBe(`${BASE.get(EXISTING)}\r\n${TEXT}`);
    const edits = applied.edits[0]?.files[0]?.edits;
    expect(edits).toHaveLength(1);
    expect(edits?.[0]?.range.start).toEqual(edits?.[0]?.range.end);
  });
  test("a file created earlier by this draft can be replaced, then appended", async () => {
    const second = 'department d { role second "Second" }';
    const applied = await result([
      write(),
      write(PATH, "create", second),
      write(PATH, "append", 'department d { role third "Third" }'),
    ]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.files.get(PATH)).toBe(`${second}\ndepartment d { role third "Third" }`);
    expect(applied.result.model.elements["role:d.helper"]).toBeUndefined();
    expect(applied.result.model.elements["role:d.third"]).toBeDefined();
  });
  test("actual structured-operation creates count as same-draft creates", async () => {
    const files = new Map(BASE);
    files.delete(EXISTING);
    const applied = await result(
      [
        { op: "ensureDepartment", department: "org:d", name: "D" },
        write(EXISTING, "create", 'department d "D" { role helper "Helper" }'),
      ],
      files,
    );
    expect(applied.ok).toBe(true);
    if (applied.ok) expect(applied.result.model.elements["role:d.helper"]).toBeDefined();
  });
  test("original-base files cannot be replaced, including with a forged created-path allowlist", async () => {
    for (const options of [
      OPTIONS,
      {
        interview: { department: "org:d", createdPaths: [EXISTING], basePaths: [] },
      } as unknown as ApplyOptions,
    ]) {
      expect(await result([write(EXISTING)], BASE, options)).toMatchObject({
        ok: false,
        failure: { reason: "file_exists", params: { file: EXISTING } },
      });
    }
  });
  test("missing trusted session context refuses even a correctly shaped path", async () => {
    expect(await result([write()], BASE, {})).toMatchObject({
      ok: false,
      failure: { reason: "not_department_owned" },
    });
  });
  test.each([
    "catalog/notes.c4v",
    "departments/other/notes.c4v",
    "departments/d/../other/notes.c4v",
    "departments/d/.git/notes.c4v",
    "departments/d/notes.bpmn",
    "c4visual.json",
    "departments/d/notes.c4v/extra",
  ])("refuses outside the explicit interview department: %s", async (path) => {
    expect(await result([write(path)])).toMatchObject({
      ok: false,
      failure: { reason: "not_department_owned" },
    });
  });
  test("append needs an existing file; broken base syntax cannot be rewritten", async () => {
    expect(await result([write(PATH, "append")])).toMatchObject({
      ok: false,
      failure: { reason: "not_found", params: { file: PATH } },
    });
    const broken = new Map(BASE);
    broken.set(EXISTING, 'department d "D" {');
    expect(await result([write(EXISTING, "append", "}")], broken)).toMatchObject({
      ok: false,
      failure: { reason: "file_has_errors" },
    });
  });
  test.each(["not valid DSL ???", "", " ", "x".repeat(20_001), `${TEXT}\u0000`, `${TEXT}\u2028`])(
    "invalid or oversized text refuses atomically",
    async (text) => {
      expect(await result([write(), write(PATH, "append", text)])).toMatchObject({
        ok: false,
        index: 1,
        failure: { reason: "invalid_text" },
      });
      expect(BASE.has(PATH)).toBe(false);
    },
  );
  test("semantic errors remain introduced findings for the normal no-new-errors gate", async () => {
    const applied = await result([write(PATH, "create", "department d { uses missing }")]);
    expect(applied.ok).toBe(true);
    if (applied.ok)
      expect(applied.introduced).toContainEqual(
        expect.objectContaining({ code: "C4V-REF-001", severity: "error" }),
      );
  });
  test("operation replay, file iteration order and hashes are deterministic", async () => {
    const operations = [write(), write(PATH, "append", 'department d { role later "Later" }')];
    const applied = await result(operations);
    expect(applied.ok).toBe(true);
    expect(applied).toStrictEqual(await result(operations, new Map([...BASE].reverse())));
  });
  test("summary excludes raw DSL but counts physical lines", () => {
    expect(summarizeOperation(write(PATH, "append", `${TEXT}\r\n`))).toEqual({
      op: "writeDepartmentText",
      params: { path: PATH, mode: "append", lines: 1 },
    });
  });
});

test("fallback preserves UTF-8 encodability: lone surrogates in text or paths are refused", async () => {
  const malformed = String.fromCharCode(0xd800);
  expect(
    await result([write(PATH, "create", `department d { role bad "${malformed}" }`)]),
  ).toMatchObject({ ok: false, failure: { reason: "invalid_text" } });
  expect(await result([write(`departments/d/${malformed}.c4v`)])).toMatchObject({
    ok: false,
    failure: { reason: "not_department_owned" },
  });
});
