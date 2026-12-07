import type { ElementKey } from "@c4visual/model";
import { AstUtils, isReference } from "langium";
import { describe, expect, test } from "vitest";
import {
  applyTextEdits,
  ast,
  createWorkspaceSession,
  isEditFailure,
  isRenameFailure,
  type LinkedWorkspace,
  planOperation,
  type ReferenceType,
  referenceText,
  renameDeclaration,
  resolveReferenceText,
} from "../src/index.js";
import { preferredDeclaration } from "../src/scope-levels.js";
import { build, elementOf } from "./build-helpers.js";
import { fileOf, link, target, targets } from "./link-helpers.js";
import { lspWorkspace } from "./lsp-helpers.js";

// One name, several namespaces at one level (spec §4): a field and a group of one object share the
// path `<object>.<id>`, a role and a `local` declaration of one department `<department>.<id>`. A
// position that takes more than one namespace (`from`: field and data; `role`, `recipients`:
// role, element and org) resolves to the declaration of a kind it accepts, whatever the source
// order; the linker, the edit API's `resolveReferenceText`, completion and the rename agree.

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/masterdata.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

/** The group `dispo` encloses its field `dispo`, so the group comes first in source order. */
const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: `system erp "ERP" {}\n`,
  [DATA]: `masterData material "Material" {
  group dispo "Disposition" {
    leading erp
    field dispo "Dispositionsmerkmal" { type amount }
  }
}
`,
  [EINKAUF]: `department einkauf "Einkauf" {
  local masterData liste "Liste" {
    group preis "Preise" {
      field preis "Preis" { type amount }
    }
  }
  process p2p "P2P" { step s "S" { reads material.dispo, liste.preis } }
  measure avg_dispo "Durchschnitt" {
    from material.dispo
    aggregation average
    time material.dispo
  }
  measure avg_preis "Durchschnittspreis" {
    from liste.preis
    aggregation average
  }
}
`,
};

/** Every reference of `linked` with the node that holds it and its reference type. */
function references(linked: LinkedWorkspace) {
  return linked.files.flatMap(({ ast: root }) =>
    AstUtils.streamAst(root)
      .flatMap((container) =>
        AstUtils.streamReferences(container).map((info) => ({
          container,
          text: info.reference.$refText,
          ref: isReference(info.reference) ? info.reference.ref : undefined,
          type: ast.reflection.getReferenceType(info) as ReferenceType,
        })),
      )
      .toArray(),
  );
}

describe("a field and a group of one object share an id", () => {
  test("`from` names the field, `reads` the group", async () => {
    const built = await build(FILES);
    expect(built.workspace.diagnostics).toEqual([]);
    expect(targets(built.workspace, EINKAUF, "material.dispo")).toEqual([
      "data:material.dispo",
      "field:material.dispo",
      "field:material.dispo",
    ]);
    expect(elementOf(built, "measure:avg_dispo", "measure").from).toBe("field:material.dispo");
  });

  test("a local object's field and group, relative to the department", async () => {
    const built = await build(FILES);
    expect(targets(built.workspace, EINKAUF, "liste.preis")).toEqual([
      "data:einkauf.liste.preis",
      "field:einkauf.liste.preis",
    ]);
    expect(elementOf(built, "measure:avg_preis", "measure").from).toBe("field:einkauf.liste.preis");
  });

  test("the edit API resolves every reference as the linker did and writes the same text", async () => {
    const linked = await link(FILES);
    const all = references(linked);
    expect(all.length).toBeGreaterThanOrEqual(6);
    for (const { container, text, ref, type } of all) {
      expect(ref, text).toBeDefined();
      expect(resolveReferenceText(linked, { node: container, type }, text), text).toBe(ref);
    }
    const measure = AstUtils.streamAst(fileOf(linked, EINKAUF).ast)
      .filter(ast.isMeasure)
      .find((candidate) => candidate.name === "avg_dispo");
    if (measure === undefined) throw new Error("no measure");
    // A planner's site is the block it writes into: it names the position's kinds itself.
    const site = {
      node: measure,
      type: "MeasureSource" as const,
      accepts: ["field", "masterData", "transactionData"],
    };
    expect(referenceText(linked, site, "field:material.dispo")).toBe("material.dispo");
    expect(referenceText(linked, site, "field:einkauf.liste.preis")).toBe("liste.preis");
  });

  test("setMeasureField writes a `from` to the field", async () => {
    const linked = await link(FILES);
    const plan = planOperation(linked, {
      op: "setMeasureField",
      measure: "measure:avg_preis",
      from: "field:material.dispo",
    });
    if (isEditFailure(plan)) throw new Error(plan.reason);
    const edits = plan.files.find((file) => file.file === EINKAUF)?.edits ?? [];
    const text = applyTextEdits(FILES[EINKAUF] ?? "", edits);
    expect(text).not.toContain("from liste.preis");
    const after = await build({ ...FILES, [EINKAUF]: text });
    expect(after.workspace.diagnostics).toEqual([]);
    expect(elementOf(after, "measure:avg_preis", "measure").from).toBe("field:material.dispo");
  });

  test("renaming the field rewrites `from` and `time`, renaming the group `reads`", async () => {
    const linked = await link(FILES);
    const renamed = async (key: ElementKey) => {
      const edit = await renameDeclaration(linked, key, "merkmal");
      if (isRenameFailure(edit)) throw new Error(edit.reason);
      const text = applyTextEdits(
        FILES[EINKAUF] ?? "",
        edit.files.find((file) => file.file === EINKAUF)?.edits ?? [],
      );
      return text.split("\n").filter((line) => line.includes("material."));
    };
    expect(await renamed("field:material.dispo")).toEqual([
      '  process p2p "P2P" { step s "S" { reads material.dispo, liste.preis } }',
      "    from material.merkmal",
      "    time material.merkmal",
    ]);
    expect(await renamed("data:material.dispo")).toEqual([
      '  process p2p "P2P" { step s "S" { reads material.merkmal, liste.preis } }',
      "    from material.dispo",
      "    time material.dispo",
    ]);
  });

  test("completion offers the name at `from` (the field) and at `reads` (the group)", async () => {
    const workspace = await lspWorkspace(FILES);
    const probe = "departments/einkauf/probe.c4v";
    const kindAt = async (text: string) => {
      await workspace.write(probe, text);
      return (await workspace.completion(probe))
        .filter((item) => item.label === "material.dispo")
        .map((item) => item.detail);
    };
    expect(
      await kindAt(`department einkauf "Einkauf" { measure m "M" { from mat<|>\n } }`),
    ).toEqual(["field"]);
    expect(
      await kindAt(
        `department einkauf "Einkauf" { process p "P" { step s "S" { reads mat<|>\n } } }`,
      ),
    ).toEqual(["group"]);
  });

  test("a group alone is still a C4V-REF-002 at `from` and `time`", async () => {
    const linked = await link({
      ...FILES,
      [DATA]: `masterData material "Material" {
  group dispo "Disposition" { leading erp }
}
`,
    });
    expect(
      linked.diagnostics
        .filter((diagnostic) => diagnostic.code === "C4V-REF-002")
        .map((diagnostic) => diagnostic.params),
    ).toEqual([
      expect.objectContaining({ keyword: "from", reference: "material.dispo", kind: "group" }),
      expect.objectContaining({ keyword: "time", reference: "material.dispo", kind: "group" }),
    ]);
  });
});

describe("a session relinks when the field of the shared id comes and goes", () => {
  test("incremental equals a fresh link", async () => {
    const groupOnly = `masterData material "Material" {
  group dispo "Disposition" { leading erp }
}
`;
    const fromTargets = (linked: LinkedWorkspace) => [
      targets(linked, EINKAUF, "material.dispo"),
      linked.diagnostics.map((diagnostic) => diagnostic.code),
    ];
    const session = createWorkspaceSession();
    const loaded = await session.load(new Map(Object.entries({ ...FILES, [DATA]: groupOnly })));
    expect(fromTargets(loaded.linked)).toEqual(
      fromTargets(await link({ ...FILES, [DATA]: groupOnly })),
    );
    const added = await session.update({ upsert: [[DATA, FILES[DATA] ?? ""]], delete: [] });
    expect(fromTargets(added.linked)).toEqual(fromTargets(await link(FILES)));
    expect(added.linked.diagnostics).toEqual([]);
    const removed = await session.update({ upsert: [[DATA, groupOnly]], delete: [] });
    expect(fromTargets(removed.linked)).toEqual(fromTargets(loaded.linked));
    expect(removed.linked.diagnostics).toHaveLength(2);
  });
});

describe("a role and a local declaration of one department share an id", () => {
  const files = (first: string, second: string): Readonly<Record<string, string>> => ({
    [EINKAUF]: `department einkauf "Einkauf" {
  ${first}
  ${second}
  process p2p "P2P" {
    lane l { role pruefer }
    step s "S" { role pruefer system pruefer }
  }
}
`,
  });
  const ROLE = `role pruefer "Prüfer/in"`;
  const SYSTEM = `local system pruefer "Prüfliste" {}`;

  test.each([
    ["the role first", files(ROLE, SYSTEM)],
    ["the local system first", files(SYSTEM, ROLE)],
  ])("`role` names the role, `system` the system: %s", async (_name, sources) => {
    const linked = await link(sources);
    expect(linked.diagnostics).toEqual([]);
    expect(targets(linked, EINKAUF, "pruefer")).toEqual([
      "role:einkauf.pruefer",
      "role:einkauf.pruefer",
      "element:einkauf.pruefer",
    ]);
    for (const { container, text, ref, type } of references(linked)) {
      expect(resolveReferenceText(linked, { node: container, type }, text)).toBe(ref);
    }
  });
});

describe("two declarations of accepted kinds", () => {
  test("the first by file path, then position", async () => {
    // `kunde.umsatz` is the catalog object's field and the department `kunde`'s local object:
    // `from` accepts both, so the source order decides, as within one namespace.
    const linked = await link({
      [SYSTEMS]: `system erp "ERP" {}
`,
      [DATA]: `masterData kunde "Kunde" {
  leading erp
  field umsatz "Umsatz" { type amount }
}
`,
      "departments/kunde/kunde.c4v": `department kunde "Kundenservice" {
  local transactionData umsatz "Umsatzliste" {}
}
`,
      [EINKAUF]: `department einkauf "Einkauf" {
  measure m "M" { from kunde.umsatz aggregation sum }
}
`,
    });
    expect(target(linked, EINKAUF, "kunde.umsatz")).toBe("field:kunde.umsatz");
    for (const { container, text, ref, type } of references(linked)) {
      expect(resolveReferenceText(linked, { node: container, type }, text)).toBe(ref);
    }
  });
});

describe("duplicates within a namespace", () => {
  test("the first declaration stays the one a reference resolves to, of whatever kind", async () => {
    // `erp` twice in the namespace `element` (the merge's C4V-ID-001): the merge keeps the actor,
    // so `leading erp` names it (C4V-REF-002), never the later system the position would accept.
    const linked = await link({
      [SYSTEMS]: `actor erp "ERP-Anbieter"\nsystem erp "ERP" {}\n`,
      [DATA]: `masterData material "Material" { leading erp }\n`,
    });
    expect(target(linked, DATA, "erp")).toBe("element:erp");
    expect(linked.diagnostics.map(({ code, params }) => [code, params.kind])).toEqual([
      ["C4V-REF-002", "actor"],
    ]);
  });

  test("preferredDeclaration: the first of each namespace, an accepted kind before the others", () => {
    const pick = (types: readonly string[], accepts?: readonly string[]) =>
      preferredDeclaration(types, (type) => type, accepts);
    expect(pick([], ["field"])).toBeUndefined();
    expect(pick(["AttributeGroup", "DataField"])).toBe("AttributeGroup");
    expect(pick(["AttributeGroup", "DataField"], ["field", "masterData"])).toBe("DataField");
    expect(pick(["AttributeGroup", "DataField"], ["system"])).toBe("AttributeGroup");
    expect(pick(["Actor", "System", "Role"], ["system"])).toBe("Actor");
    expect(pick(["Actor", "System", "Role"], ["system", "role"])).toBe("Role");
    expect(pick(["HeaderStatement"], ["field"])).toBe("HeaderStatement");
  });
});
