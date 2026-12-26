import {
  CommitId,
  DiagnosticCodeSchema,
  ElementKeySchema,
  IsoDateTime,
  isSafeRelativePath,
  isWorkspaceFilePath,
  MAX_PATH_LENGTH,
  OrgKeySchema,
  queryList,
  RefName,
  RefOrCommit,
  refKind,
  SafeRelativePath,
  SeveritySchema,
  WritableRef,
} from "@c4visual/api-contract";
import * as model from "@c4visual/model";
import { describe, expect, test } from "vitest";

const SHA1 = "0123456789abcdef0123456789abcdef01234567";
const SHA256 = "0123456789abcdef".repeat(4);

describe("CommitId", () => {
  test("accepts full lowercase SHA-1 and SHA-256 ids", () => {
    expect(CommitId.safeParse(SHA1).success).toBe(true);
    expect(CommitId.safeParse(SHA256).success).toBe(true);
  });

  test("rejects abbreviated, uppercase and non-hex ids", () => {
    for (const value of [SHA1.slice(0, 7), SHA1.toUpperCase(), `${SHA1.slice(0, 39)}g`, "", 42]) {
      expect(CommitId.safeParse(value).success).toBe(false);
    }
  });
});

describe("IsoDateTime", () => {
  test("accepts UTC timestamps as git dates are recorded", () => {
    expect(IsoDateTime.safeParse("2026-11-04T18:40:53.000Z").success).toBe(true);
    expect(IsoDateTime.safeParse("2026-11-04").success).toBe(false);
  });
});

describe("refKind and RefName", () => {
  test("classifies the managed ref names of ADR-0004", () => {
    expect(refKind("main")).toBe("main");
    expect(refKind("scenario/erp-2027")).toBe("scenario");
    expect(refKind("proposal/42")).toBe("proposal");
    expect(refKind("snapshot/ist-2026-q4")).toBe("snapshot");
  });

  test("demo/<slug> is the read-only demo ref kind of ADR-0035", () => {
    expect(refKind("demo/main")).toBe("demo");
    expect(refKind("demo/soll-2027")).toBe("demo");
    for (const name of [
      "demo",
      "demo/",
      "demo/Main",
      "demo/scenario/soll-2027",
      "refs/demo/main",
    ]) {
      expect(refKind(name), name).toBeUndefined();
    }
  });

  test("rejects names the app does not manage", () => {
    const invalid = [
      "",
      "master",
      "HEAD",
      "refs/heads/main",
      "feature/x",
      "scenario",
      "scenario/",
      "scenario/Erp",
      "scenario/erp_2027",
      "scenario/-erp",
      "scenario/erp-",
      "scenario/erp--2027",
      "scenario/erp/2027",
      "snapshot/ist.2026",
      `scenario/${"a".repeat(65)}`,
    ];
    for (const name of invalid) {
      expect(refKind(name), name).toBeUndefined();
      expect(RefName.safeParse(name).success, name).toBe(false);
    }
  });

  test("accepts slugs up to 64 characters", () => {
    expect(RefName.safeParse(`scenario/${"a".repeat(64)}`).success).toBe(true);
  });
});

describe("RefOrCommit and WritableRef", () => {
  test("the read routes take a ref name or a full commit id", () => {
    expect(RefOrCommit.safeParse("main").success).toBe(true);
    expect(RefOrCommit.safeParse("snapshot/ist-2026-q4").success).toBe(true);
    expect(RefOrCommit.safeParse(SHA1).success).toBe(true);
    expect(RefOrCommit.safeParse(SHA1.slice(0, 12)).success).toBe(false);
  });

  test("uploads commit to main or a scenario only", () => {
    expect(WritableRef.safeParse("main").success).toBe(true);
    expect(WritableRef.safeParse("scenario/erp-2027").success).toBe(true);
    for (const ref of ["snapshot/ist-2026-q4", "proposal/42", "demo/main", SHA1, "feature/x"]) {
      expect(WritableRef.safeParse(ref).success, ref).toBe(false);
    }
  });
});

describe("model value schemas", () => {
  test("ElementKeySchema accepts keys of every namespace and rejects other strings", () => {
    for (const key of ["org:einkauf", "element:erp.pps", "role:vertrieb.innendienst"]) {
      expect(ElementKeySchema.safeParse(key).success, key).toBe(true);
    }
    for (const value of ["erp", "system:erp", "element:", "element:erp..pps", 1]) {
      expect(ElementKeySchema.safeParse(value).success, String(value)).toBe(false);
    }
  });

  test("OrgKeySchema accepts org keys only", () => {
    expect(OrgKeySchema.safeParse("org:einkauf").success).toBe(true);
    expect(OrgKeySchema.safeParse("element:erp").success).toBe(false);
    expect(OrgKeySchema.safeParse("einkauf").success).toBe(false);
  });

  test("SeveritySchema and DiagnosticCodeSchema follow the model and spec §15", () => {
    expect(SeveritySchema.options).toEqual(["error", "warning", "info"]);
    expect(DiagnosticCodeSchema.safeParse("C4V-MD-001").success).toBe(true);
    for (const code of ["C4V-MD-1", "c4v-md-001", "MD-001", "C4V-001"]) {
      expect(DiagnosticCodeSchema.safeParse(code).success, code).toBe(false);
    }
  });
});

describe("queryList", () => {
  const list = queryList(SeveritySchema);

  test("parses one value and repeated values to an array", () => {
    expect(list.parse("error")).toEqual(["error"]);
    expect(list.parse(["error", "info"])).toEqual(["error", "info"]);
  });

  test("rejects invalid items and empty lists", () => {
    expect(list.safeParse("fatal").success).toBe(false);
    expect(list.safeParse(["error", "fatal"]).success).toBe(false);
    expect(list.safeParse([]).success).toBe(false);
    expect(list.safeParse("").success).toBe(false);
  });
});

describe("upload paths", () => {
  // The rules themselves are tested in packages/model (test/paths.test.ts).
  test("re-exports the path check of @c4visual/model", () => {
    expect(isSafeRelativePath).toBe(model.isSafeRelativePath);
    expect(MAX_PATH_LENGTH).toBe(model.MAX_PATH_LENGTH);
  });

  test("SafeRelativePath accepts what isSafeRelativePath accepts", () => {
    expect(SafeRelativePath.safeParse("catalog/systems.c4v").success).toBe(true);
    expect(SafeRelativePath.safeParse("../catalog/systems.c4v").success).toBe(false);
    expect(SafeRelativePath.safeParse("catalog\\systems.c4v").success).toBe(false);
  });

  test("isWorkspaceFilePath follows the workspace layout of spec §3", () => {
    const inside = [
      "c4visual.json",
      "catalog/systems.c4v",
      "catalog/ot/hall-1.c4v",
      "departments/einkauf/einkauf.c4v",
      "departments/vertrieb/processes/o2c.bpmn",
      "departments/vertrieb/sub/dir/more.c4v",
      "catalog/anleitungen/erp-fehler.md",
      "departments/einkauf/notes.md",
    ];
    for (const path of inside) {
      expect(isWorkspaceFilePath(path), path).toBe(true);
    }
    const outside = [
      "README.md",
      "systems.c4v",
      "catalog/c4visual.json",
      "catalog/process.bpmn",
      "catalog/systems.c4v.bak",
      "departments/einkauf.c4v",
      "departments/ein-kauf/einkauf.c4v",
      "departments/ein-kauf/notes.md",
      "departments/notes.md",
      "departments/einkauf/notes.MD",
      "departments/../catalog/x.c4v",
      "other/x.c4v",
    ];
    for (const path of outside) {
      expect(isWorkspaceFilePath(path), path).toBe(false);
    }
  });
});
