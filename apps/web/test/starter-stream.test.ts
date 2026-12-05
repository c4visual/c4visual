// The starter value stream on the empty process map (#234): only Experts and admins are offered
// it, in Key-User and Expert mode, on refs forms edit; the one operation it sends holds
// Order-to-Cash with its eight stages in order, ASCII ids and the names of the UI language, and
// passes the API's schema.
import { EditOperationSchema } from "@c4visual/api-contract";
import { getResources, locales } from "@c4visual/i18n";
import { STARTER_VALUE_STREAM, starterValueStream } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  starterStreamModes,
  starterStreamOperation,
} from "../src/features/process-journey/starter-stream";

describe("starterStreamModes", () => {
  test("Experts and admins, not KeyUsers or viewers, not in Management mode", () => {
    const at = (role: Parameters<typeof starterStreamModes>[0]["role"], audience = "expert") =>
      starterStreamModes({ role, ref: "main", audience: audience as "expert" });
    expect(at("expert")).toEqual({ primary: "commit", alternative: "propose" });
    expect(at("admin")).toEqual({ primary: "commit", alternative: "propose" });
    expect(at("expert", "keyuser")).toEqual({ primary: "commit", alternative: "propose" });
    expect(at("expert", "management")).toBeUndefined();
    expect(at("keyuser")).toBeUndefined();
    expect(at("viewer")).toBeUndefined();
    expect(at(null)).toBeUndefined();
  });

  test("on main, a scenario and a proposal ref; not on a snapshot", () => {
    const on = (ref: string) => starterStreamModes({ role: "expert", ref, audience: "expert" });
    expect(on("scenario/soll-2027")).toBeDefined();
    expect(on("proposal/7")).toEqual({ primary: "commit" });
    expect(on("snapshot/ist-2026")).toBeUndefined();
  });
});

describe("starterStreamOperation", () => {
  test.each(locales)("%s: Order-to-Cash with its eight stages in order", (locale) => {
    const names = getResources(locale, "ui").import.template.starter.valueStream;
    const operation = starterStreamOperation(starterValueStream(names));
    expect(EditOperationSchema.safeParse(operation).success).toBe(true);
    expect(operation).toMatchObject({ op: "addValueStream", id: "order_to_cash" });
    expect(operation.stages?.map((stage) => stage.id)).toEqual([...STARTER_VALUE_STREAM.stages]);
    for (const stage of operation.stages ?? []) {
      expect(stage.id).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(stage.name, stage.id).not.toBe(stage.id);
    }
  });

  test("German names in a German UI", () => {
    const names = getResources("de", "ui").import.template.starter.valueStream;
    expect(starterStreamOperation(starterValueStream(names)).stages?.map((s) => s.name)).toEqual([
      "Anfrage",
      "Angebot",
      "Auftrag",
      "Planung",
      "Fertigung",
      "Versand",
      "Faktura",
      "Zahlung",
    ]);
  });
});
