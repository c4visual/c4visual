// Real error mappers used by forms, imports and the three merge actions.
import { expect, test } from "vitest";
import { editProblem } from "../src/features/edit/errors";
import { saveProblem, saveProblemParams } from "../src/features/editor/save";
import { importProblem } from "../src/features/import/errors";
import { actionProblem } from "../src/features/proposals/proposal-actions";
import { refreshProblem } from "../src/features/proposals/proposal-refresh";
import { scenarioRefreshProblem } from "../src/features/scenarios/scenario-refresh";
import { createI18n } from "../src/i18n";
import { ApiRequestError } from "../src/lib/api";

const PATH = "departments/vertrieb/O2C.bpmn";
const TWIN = "departments/vertrieb/o2c.bpmn";
const mappers = [
  {
    name: "guided form",
    map: (error: ApiRequestError) =>
      editProblem(error, { ref: "main", operations: [], technical: false }),
  },
  {
    name: "technical guided/process form",
    map: (error: ApiRequestError) =>
      editProblem(error, { ref: "main", operations: [], technical: true }),
  },
  { name: "import", map: (error: ApiRequestError) => importProblem(error, "main") },
  {
    name: "proposal merge",
    map: (error: ApiRequestError) => actionProblem(error, "main", "merge"),
  },
  { name: "proposal refresh", map: (error: ApiRequestError) => refreshProblem(error, "main") },
  { name: "scenario refresh", map: (error: ApiRequestError) => scenarioRefreshProblem(error) },
];

test.each(mappers)(
  "$name names both colliding paths in German and English, never nothing/up-to-date",
  ({ map }) => {
    const error = new ApiRequestError("invalid_changes", 422, "Untranslated backend text", {
      reason: "unsafe-path",
      path: PATH,
      twin: TWIN,
    });
    const found = map(error);
    expect(found.key).toMatch(/caseTwin$/);
    expect(found.params).toMatchObject({ path: PATH, twin: TWIN });
    if ("reload" in found) expect(found.reload).toBe(false);
    for (const locale of ["de", "en"] as const) {
      const text = createI18n(locale).t(found.key, { ...found.params, target: "main" });
      expect(text).toContain(PATH);
      expect(text).toContain(TWIN);
      expect(text).toContain("Windows");
      expect(text).not.toContain("Untranslated backend text");
    }
  },
);

test.each(mappers)(
  "$name explains a device-name or legacy unsafe-path response without twin metadata",
  ({ map }) => {
    const path = "departments/con/con.c4v";
    const found = map(
      new ApiRequestError("invalid_changes", 422, "x", { reason: "unsafe-path", path }),
    );
    expect(found.key).toMatch(/unsafePath$/);
    for (const locale of ["de", "en"] as const) {
      const text = createI18n(locale).t(found.key, { ...found.params, target: "main" });
      expect(text).toContain(path);
      expect(text).toContain("Windows");
      expect(text).toContain("con");
      expect(text).not.toMatch(/{{[^}]+}}/);
    }
  },
);

test("the process modeler's existing save mapper already names the same unsafe path and rule", () => {
  const found = saveProblem(
    new ApiRequestError("invalid_changes", 422, "x", {
      reason: "unsafe-path",
      path: PATH,
      twin: TWIN,
    }),
    "main",
  );
  expect(found.key).toBe("editor.save.errors.unsafePath");
  for (const locale of ["de", "en"] as const) {
    const i18n = createI18n(locale);
    const text = i18n.t(found.key, saveProblemParams(found, i18n.t));
    expect(text).toContain(PATH);
    expect(text).toContain("Windows");
  }
});
