import {
  type CompanyModel,
  composeRenames,
  diff,
  type RenamedKeys,
  renamedKeysOf,
  renamedKeysProblem,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { department, group, masterData, model, module, role, system } from "./builders";

// renamedKeysProblem: a client's `renamedKeys` map only genuine renames (ADR-0021).

describe("renamedKeysProblem", () => {
  test("a single fake pair between two keys declared on both sides is refused", () => {
    // Nothing is renamed, `old` and `victim` exist before and after.
    const before = model(
      system("erp"),
      masterData("old"),
      masterData("victim", { leading: "erp" }),
    );
    const after = model(system("erp"), masterData("old", { leading: "erp" }), masterData("victim"));
    expect(renamedKeysProblem(before, after, { "data:old": "data:victim" })).toEqual({
      from: "data:old",
      to: "data:victim",
      check: "from-still-declared",
    });
  });

  test("a fake swap is refused: both keys stay declared", () => {
    const both = model(masterData("a"), masterData("b"));
    expect(renamedKeysProblem(both, both, { "data:a": "data:b", "data:b": "data:a" })).toEqual({
      from: "data:a",
      to: "data:b",
      check: "from-still-declared",
    });
  });

  test("an F2 rename with parts holds", () => {
    const before = model(
      system("erp"),
      module("erp.pps"),
      module("erp.fibu"),
      masterData("material"),
      group("material.dispo", { leading: "erp" }),
    );
    const after = model(
      system("sap"),
      module("sap.pps"),
      module("sap.fibu"),
      masterData("material"),
      group("material.dispo", { leading: "sap" }),
    );
    const renamed: RenamedKeys = {
      "element:erp": "element:sap",
      "element:erp.fibu": "element:sap.fibu",
      "element:erp.pps": "element:sap.pps",
    };
    expect(renamedKeysProblem(before, after, renamed)).toBeUndefined();
    // A part renamed on its own keeps its owner.
    const part = model(system("erp"), module("erp.planung"), module("erp.fibu"));
    const parts = model(system("erp"), module("erp.pps"), module("erp.fibu"));
    expect(renamedKeysProblem(parts, part, { "element:erp.pps": "element:erp.planung" })).toBe(
      undefined,
    );
    // An attribute group renamed with its object.
    const groupBefore = model(system("erp"), masterData("material"), group("material.dispo"));
    const groupAfter = model(system("erp"), masterData("artikel"), group("artikel.dispo"));
    expect(
      renamedKeysProblem(groupBefore, groupAfter, {
        "data:material": "data:artikel",
        "data:material.dispo": "data:artikel.dispo",
      }),
    ).toBeUndefined();
    // Nothing renamed: nothing to check.
    expect(renamedKeysProblem(before, after, {})).toBeUndefined();
  });

  test("a part renamed and its owner renamed, composed into one save, holds", () => {
    // The editor composes F2 renames (recordRenamedKeys): erp.x → y, then erp → sap, gives
    // { erp → sap, erp.x → sap.y }, in either order of the two renames.
    const before = model(system("erp"), module("erp.x"), module("erp.z"));
    const after = model(system("sap"), module("sap.y"), module("sap.z"));
    expect(
      renamedKeysProblem(before, after, {
        "element:erp": "element:sap",
        "element:erp.x": "element:sap.y",
        "element:erp.z": "element:sap.z",
      }),
    ).toBeUndefined();
    // Under the new owner the pair still has to be injective.
    expect(
      renamedKeysProblem(before, model(system("sap"), module("sap.y")), {
        "element:erp": "element:sap",
        "element:erp.x": "element:sap.y",
        "element:erp.z": "element:sap.y",
      })?.check,
    ).toBe("not-injective");
  });

  test("a promote holds: a department's local system moves to the catalog, parts included", () => {
    const before = model(
      department("einkauf"),
      system("einkauf.tool", { local: true }),
      module("einkauf.tool.export", { local: true }),
    );
    const after = model(department("einkauf"), system("tool"), module("tool.export"));
    expect(
      renamedKeysProblem(before, after, {
        "element:einkauf.tool": "element:tool",
        "element:einkauf.tool.export": "element:tool.export",
      }),
    ).toBeUndefined();
    // A promote under another id, and a role renamed in its department.
    const renamedId = model(department("einkauf"), system("werkzeug"), module("werkzeug.export"));
    expect(
      renamedKeysProblem(before, renamedId, {
        "element:einkauf.tool": "element:werkzeug",
        "element:einkauf.tool.export": "element:werkzeug.export",
      }),
    ).toBeUndefined();
    expect(
      renamedKeysProblem(
        model(department("einkauf"), role("einkauf.einkaeufer")),
        model(department("einkauf"), role("einkauf.disponent")),
        { "role:einkauf.einkaeufer": "role:einkauf.disponent" },
      ),
    ).toBeUndefined();
  });

  test("each check, in order", () => {
    const before = model(system("erp"), system("crm"), module("erp.pps"), masterData("material"));
    const after = model(system("sap"), system("crm"), module("sap.pps"), masterData("artikel"));
    const check = (renamed: RenamedKeys) => renamedKeysProblem(before, after, renamed)?.check;
    expect(check({ "element:mes": "element:sap" })).toBe("from-not-declared");
    expect(check({ "element:crm": "element:sap" })).toBe("from-still-declared");
    expect(check({ "element:erp": "element:s4" })).toBe("to-not-declared");
    expect(check({ "element:erp": "element:crm" })).toBe("to-declared-before");
    expect(check({ "element:erp.pps": "element:sap" })).toBe("kind-changed");
    expect(check({ "data:material": "element:sap" })).toBe("kind-changed");
    expect(
      renamedKeysProblem(model(system("erp"), system("mes")), model(system("sap")), {
        "element:erp": "element:sap",
        "element:mes": "element:sap",
      }),
    ).toEqual({ from: "element:mes", to: "element:sap", check: "not-injective" });
    // The part's owner is renamed, but the part moves to another owner.
    const moved = model(system("sap"), system("mes"), module("mes.pps"));
    const owned = model(system("erp"), system("mes"), module("erp.pps"));
    expect(
      renamedKeysProblem(owned, moved, {
        "element:erp": "element:sap",
        "element:erp.pps": "element:mes.pps",
      }),
    ).toEqual({ from: "element:erp.pps", to: "element:mes.pps", check: "owner-not-followed" });
    // A part moved to another, unrenamed owner.
    const twoBefore = model(system("erp"), system("mes"), module("erp.pps"));
    const twoAfter = model(system("erp"), system("mes"), module("mes.pps"));
    expect(
      renamedKeysProblem(twoBefore, twoAfter, { "element:erp.pps": "element:mes.pps" }),
    ).toEqual({ from: "element:erp.pps", to: "element:mes.pps", check: "owner-not-followed" });
    // A top-level system renamed into a module of a renamed system.
    expect(
      renamedKeysProblem(
        model(system("erp"), module("erp.pps"), system("mes")),
        model(system("sap"), module("sap.pps"), module("sap.mes")),
        { "element:erp": "element:sap", "element:mes": "element:sap.mes" },
      )?.check,
    ).toBe("kind-changed");
  });

  test("deleting b and renaming a to b in one change is refused (split the change)", () => {
    const before = model(system("a"), system("b"));
    const after = model(system("b"));
    expect(renamedKeysProblem(before, after, { "element:a": "element:b" })).toEqual({
      from: "element:a",
      to: "element:b",
      check: "to-declared-before",
    });
  });

  test("the first failing pair by key, independent of the map's order", () => {
    const before = model(system("a"), system("b"));
    const after = model(system("a"), system("b"));
    const forward = renamedKeysProblem(before, after, {
      "element:b": "element:x",
      "element:a": "element:y",
    });
    expect(forward).toEqual({ from: "element:a", to: "element:y", check: "from-still-declared" });
  });
});

// Moved from apps/server: the CLI's `diff` reads the renamed-key trailers as well.

describe("renamedKeysOf", () => {
  /** A model of `keys`: a key with a dot is a module, else a system, unless `kinds` names one. */
  const modelOf = (keys: Iterable<string>, kinds: Record<string, string> = {}): CompanyModel =>
    ({
      elements: Object.fromEntries(
        [...keys].map((key) => [
          key,
          { kind: kinds[key] ?? (key.includes(".") ? "module" : "system") },
        ]),
      ),
    }) as unknown as CompanyModel;
  const inputKeys = ["element:erp", "element:erp.pps", "element:crm", "element:plm"];
  const input = modelOf(inputKeys);
  /** The model after: `input` without `gone`, with `added` (`kinds` as for `modelOf`). */
  const after = (
    gone: readonly string[],
    added: readonly string[],
    kinds: Record<string, string> = {},
  ): CompanyModel => modelOf([...inputKeys.filter((key) => !gone.includes(key)), ...added], kinds);
  /** `renamedKeysOf` of commits with change sets from files (a client's renamed keys). */
  const keysOf = (commits: readonly (readonly string[])[], from: CompanyModel, to: CompanyModel) =>
    renamedKeysOf(
      commits.map((values) => ({ values, planned: false })),
      from,
      to,
    );

  test("composes the commits oldest first; one commit's renames happen at once", () => {
    expect(
      keysOf(
        [
          ["element:erp -> element:sap", "element:erp.pps -> element:sap.pps"],
          ["element:sap -> element:s4", "element:sap.pps -> element:s4.pps"],
        ],
        input,
        after(["element:erp", "element:erp.pps"], ["element:s4", "element:s4.pps"]),
      ),
    ).toEqual({ "element:erp": "element:s4", "element:erp.pps": "element:s4.pps" });
  });

  test("leaves out keys renamed back, keys the input lacks and keys created meanwhile", () => {
    expect(
      keysOf([["element:erp -> element:sap"], ["element:sap -> element:erp"]], input, input),
    ).toEqual({});
    expect(keysOf([["element:new -> element:newer"]], input, after([], ["element:newer"]))).toEqual(
      {},
    );
    // crm is renamed away first; the crm a later commit renames is a new element.
    expect(
      keysOf(
        [["element:crm -> element:sf"], ["element:crm -> element:other"]],
        input,
        after(["element:crm"], ["element:sf", "element:other"]),
      ),
    ).toEqual({ "element:crm": "element:sf" });
    // Renamed back and on again: the input key follows.
    expect(
      keysOf(
        [
          ["element:erp -> element:sap"],
          ["element:sap -> element:erp"],
          ["element:erp -> element:s4"],
        ],
        input,
        after(["element:erp"], ["element:s4"]),
      ),
    ).toEqual({ "element:erp": "element:s4" });
  });

  test("maps only a rename both compiles agree with: old key gone, new key new", () => {
    // The forged rename: crm is still declared, and erp, the target, was declared before.
    expect(keysOf([["element:crm -> element:erp"]], input, input)).toEqual({});
    // The target existed before (the old key is gone): no rename onto a declared element.
    expect(keysOf([["element:crm -> element:erp"]], input, after(["element:crm"], []))).toEqual({});
    // The old key is still declared (the new one is new): both elements live on.
    expect(keysOf([["element:crm -> element:sf"]], input, after([], ["element:sf"]))).toEqual({});
    // The new key is not declared after: nothing to map onto.
    expect(keysOf([["element:crm -> element:sf"]], input, after(["element:crm"], []))).toEqual({});
    // A swap in one commit: both keys are declared on both sides, so neither maps.
    expect(
      keysOf([["element:erp -> element:crm", "element:crm -> element:erp"]], input, input),
    ).toEqual({});
    // A planned mapLocal maps a local onto an existing element; a client's mapping never does.
    const mapped = after(["element:plm"], []);
    const mapLocal = { values: ["element:plm -> element:erp"], planned: true };
    expect(renamedKeysOf([mapLocal], input, mapped)).toEqual({ "element:plm": "element:erp" });
    expect(renamedKeysOf([{ ...mapLocal, planned: false }], input, mapped)).toEqual({});
    // A chain is planned only if every commit of it was: a client's plm -> x, then a mapped x.
    const chain = (planned: boolean) => [
      { values: ["element:plm -> element:x"], planned },
      { values: ["element:x -> element:erp"], planned: true },
    ];
    expect(renamedKeysOf(chain(true), input, mapped)).toEqual({ "element:plm": "element:erp" });
    expect(renamedKeysOf(chain(false), input, mapped)).toEqual({});
    // A chain is checked by its ends: the key in between never needs to exist.
    expect(
      keysOf(
        [["element:crm -> element:sap"], ["element:sap -> element:s4"]],
        input,
        after(["element:crm"], ["element:s4"]),
      ),
    ).toEqual({ "element:crm": "element:s4" });
  });

  test("checks a client's composed chain with renamedKeysProblem, pair by pair", () => {
    // Each commit renames one system, so each passed the check at its save; but in between the
    // element became a module (same key, new kind): the composed crm -> s4 changes the kind.
    const kindChain = [["element:crm -> element:sap"], ["element:sap -> element:s4"]];
    const kindChanged = after(["element:crm"], ["element:s4"], { "element:s4": "module" });
    expect(keysOf(kindChain, input, kindChanged)).toEqual({});
    // The other pairs still map.
    expect(
      keysOf(
        [...kindChain, ["element:plm -> element:teamcenter"]],
        input,
        after(["element:crm", "element:plm"], ["element:s4", "element:teamcenter"], {
          "element:s4": "module",
        }),
      ),
    ).toEqual({ "element:plm": "element:teamcenter" });

    // crm -> sf, then sf deleted and plm renamed to sf: two keys before compose onto one key
    // after. Neither is a rename of sf, so neither maps; erp -> sap (with its part) still does.
    const notInjective = [
      [
        "element:crm -> element:sf",
        "element:erp -> element:sap",
        "element:erp.pps -> element:sap.pps",
      ],
      ["element:plm -> element:sf"],
    ];
    const merged = after(
      ["element:crm", "element:plm", "element:erp", "element:erp.pps"],
      ["element:sf", "element:sap", "element:sap.pps"],
    );
    expect(keysOf(notInjective, input, merged)).toEqual({
      "element:erp": "element:sap",
      "element:erp.pps": "element:sap.pps",
    });
    expect(
      keysOf([["element:crm -> element:sf"], ["element:plm -> element:sf"]], input, merged),
    ).toEqual({});

    // A part that does not follow its owner: erp -> s4, but erp.pps -> sap.pps.
    expect(
      keysOf(
        [
          ["element:erp -> element:sap", "element:erp.pps -> element:sap.pps"],
          ["element:sap -> element:s4"],
        ],
        input,
        after(["element:erp", "element:erp.pps"], ["element:s4", "element:sap.pps"]),
      ),
    ).toEqual({ "element:erp": "element:s4" });
    // A planned owner rename is the context of a client's part rename after it.
    expect(
      renamedKeysOf(
        [
          {
            values: ["element:erp -> element:sap", "element:erp.pps -> element:sap.pps"],
            planned: true,
          },
          { values: ["element:sap.pps -> element:sap.planung"], planned: false },
        ],
        input,
        after(["element:erp", "element:erp.pps"], ["element:sap", "element:sap.planung"]),
      ),
    ).toEqual({ "element:erp": "element:sap", "element:erp.pps": "element:sap.planung" });
  });

  test("a map keeps its target's own rename, in either commit order", () => {
    // A planned mapLocal of plm onto erp and a client's F2 rename of erp to sap: both end on sap.
    const map = { values: ["element:plm -> element:erp"], planned: true };
    const rename = {
      values: ["element:erp -> element:sap", "element:erp.pps -> element:sap.pps"],
      planned: false,
    };
    const output = after(
      ["element:plm", "element:erp", "element:erp.pps"],
      ["element:sap", "element:sap.pps"],
    );
    const expected = {
      "element:erp": "element:sap",
      "element:erp.pps": "element:sap.pps",
      "element:plm": "element:sap",
    };
    expect(renamedKeysOf([map, rename], input, output)).toEqual(expected);
    expect(
      renamedKeysOf([rename, { ...map, values: ["element:plm -> element:sap"] }], input, output),
    ).toEqual(expected);
    // A client's rename of the target that is no rename (onto crm, declared before) maps nothing,
    // and the map that moved with it neither.
    expect(
      renamedKeysOf(
        [map, { values: ["element:erp -> element:crm"], planned: false }],
        input,
        after(["element:plm", "element:erp"], []),
      ),
    ).toEqual({});
  });

  test("skips malformed values and sorts by the key before", () => {
    expect(
      keysOf(
        [["element:plm->element:x", "element:plm -> ", "element:erp -> element:sap"]],
        input,
        after(["element:erp", "element:plm"], ["element:sap", "element:x"]),
      ),
    ).toEqual({ "element:erp": "element:sap" });
    expect(
      Object.keys(
        keysOf(
          [["element:plm -> element:a", "element:crm -> element:b"]],
          input,
          after(["element:plm", "element:crm"], ["element:a", "element:b"]),
        ),
      ),
    ).toEqual(["element:crm", "element:plm"]);
    expect(keysOf([], input, input)).toEqual({});
  });
});

describe("composeRenames", () => {
  const modelOf = (...keys: string[]): CompanyModel =>
    ({
      elements: Object.fromEntries(keys.map((key) => [key, { key, kind: "system", name: key }])),
    }) as unknown as CompanyModel;

  test("undoes the renames toward `before`, then applies those toward `after`", () => {
    // Merge base: erp, crm. Before: erp → sap. After: erp → s4, crm → salesforce.
    const before = modelOf("element:sap", "element:crm");
    const after = modelOf("element:s4", "element:salesforce");
    expect(
      composeRenames(
        { "element:erp": "element:sap" },
        { "element:crm": "element:salesforce", "element:erp": "element:s4" },
        before,
        after,
        modelOf("element:erp", "element:crm"),
      ),
    ).toEqual({ "element:crm": "element:salesforce", "element:sap": "element:s4" });
  });

  test("leaves out a key renamed back and pairs that do not apply", () => {
    // Renamed to sap on both sides: no change. A rename onto a key `before` declares: none.
    expect(
      composeRenames(
        { "element:erp": "element:sap" },
        { "element:erp": "element:sap" },
        modelOf("element:sap"),
        modelOf("element:sap"),
        modelOf("element:erp"),
      ),
    ).toEqual({});
    expect(
      composeRenames(
        {},
        { "element:erp": "element:plm" },
        modelOf("element:erp", "element:plm"),
        modelOf("element:plm"),
        modelOf("element:erp", "element:plm"),
      ),
    ).toEqual({});
  });

  test("a local mapped onto erp, then erp renamed to sap: composes in both directions", () => {
    // Merge base: Vertrieb's local Excel and erp. Main maps the Excel onto erp (planned), then a
    // client renames erp to sap. The scenario adds crm, so both sides moved on.
    const base = model(
      department("vertrieb"),
      system("vertrieb.excel", { name: "Excel", local: true }),
      system("erp", { name: "ERP" }),
    );
    const main = model(department("vertrieb"), system("sap", { name: "ERP" }));
    const scenario = model(...Object.values(base.elements), system("crm"));
    const towardMain = renamedKeysOf(
      [
        { values: ["element:vertrieb.excel -> element:erp"], planned: true },
        { values: ["element:erp -> element:sap"], planned: false },
      ],
      base,
      main,
    );
    expect(towardMain).toEqual({
      "element:erp": "element:sap",
      "element:vertrieb.excel": "element:sap",
    });
    const keysOfDiff = (result: ReturnType<typeof diff>) => ({
      added: result.added.map((entry) => entry.key),
      removed: result.removed.map((entry) => entry.key),
      changed: result.changed.map((entry) => [entry.key, entry.fields[0]?.path, entry.fields[0]]),
    });

    // Scenario → main: erp renamed to sap, the Excel gone (mapped), crm gone.
    const forward = composeRenames({}, towardMain, scenario, main, base);
    expect(keysOfDiff(diff(scenario, main, { renamedKeys: forward }))).toEqual({
      added: [],
      removed: ["element:crm", "element:vertrieb.excel"],
      changed: [
        [
          "element:sap",
          ["key"],
          { type: "value", path: ["key"], before: "element:erp", after: "element:sap" },
        ],
      ],
    });
    // Main → scenario: sap back to erp only; the map is not undone, so the Excel is added.
    const backward = composeRenames(towardMain, {}, main, scenario, base);
    expect(backward).toEqual({ "element:sap": "element:erp" });
    expect(keysOfDiff(diff(main, scenario, { renamedKeys: backward }))).toEqual({
      added: ["element:crm", "element:vertrieb.excel"],
      removed: [],
      changed: [
        [
          "element:erp",
          ["key"],
          { type: "value", path: ["key"], before: "element:sap", after: "element:erp" },
        ],
      ],
    });
  });

  test("histories that converge on one key map each element back to its own original", () => {
    const base = modelOf("element:a", "element:b");
    // `before` renamed a to x, `after` renamed b to x: before's x is a, after's x is b.
    const ab: RenamedKeys = { "element:a": "element:x" };
    const bx: RenamedKeys = { "element:b": "element:x" };
    expect(
      composeRenames(
        ab,
        bx,
        modelOf("element:x", "element:b"),
        modelOf("element:a", "element:x"),
        base,
      ),
    ).toEqual({ "element:b": "element:x", "element:x": "element:a" });
    // The other direction.
    expect(
      composeRenames(
        bx,
        ab,
        modelOf("element:a", "element:x"),
        modelOf("element:x", "element:b"),
        base,
      ),
    ).toEqual({ "element:a": "element:x", "element:x": "element:b" });
    // Chains that meet: `before` a → x; `after` a → y and b → x.
    const meeting: RenamedKeys = { "element:a": "element:y", "element:b": "element:x" };
    expect(
      composeRenames(
        ab,
        meeting,
        modelOf("element:x", "element:b"),
        modelOf("element:y", "element:x"),
        base,
      ),
    ).toEqual({ "element:b": "element:x", "element:x": "element:y" });
    expect(
      composeRenames(
        meeting,
        ab,
        modelOf("element:y", "element:x"),
        modelOf("element:x", "element:b"),
        base,
      ),
    ).toEqual({ "element:x": "element:b", "element:y": "element:x" });
    // A swap without an anchor stays none.
    expect(
      composeRenames({}, { "element:a": "element:b", "element:b": "element:a" }, base, base, base),
    ).toEqual({});
  });

  test("never undoes a map: the merge base declared its target already", () => {
    // Merge base: erp and the local einkauf.tool. `before` (main) mapped the local onto erp;
    // `after` (the scenario) still declares it. The local is added, erp is no rename of it.
    const mergeBase = modelOf("element:erp", "element:einkauf.tool");
    expect(
      composeRenames(
        { "element:einkauf.tool": "element:erp" },
        {},
        modelOf("element:erp"),
        mergeBase,
        mergeBase,
      ),
    ).toEqual({});
    // `after` renamed the map's target: that rename still applies.
    expect(
      composeRenames(
        { "element:einkauf.tool": "element:erp" },
        { "element:erp": "element:sap" },
        modelOf("element:erp"),
        modelOf("element:sap", "element:einkauf.tool"),
        mergeBase,
      ),
    ).toEqual({ "element:erp": "element:sap" });
  });
});
