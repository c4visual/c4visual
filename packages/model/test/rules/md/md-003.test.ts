import { describe, expect, test } from "vitest";
import { md003 } from "../../../src/rules/md/md-003";
import { asset, group, iface, masterData, model, module, range, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";
const systems = (...ids: string[]) => ids.map((id) => system(id));

describe("C4V-MD-003 consumer without an interface carrying the data", () => {
  test("is a warning", () => {
    expect(md003.code).toBe("C4V-MD-003");
    expect(md003.severity).toBe("warning");
  });

  test("fires exactly for the webshop ← Kundenstamm in the example", () => {
    expect(md003.check(musterMasterData())).toEqual([
      {
        code: "C4V-MD-003",
        severity: "warning",
        params: { data: "data:kunde", consumer: "element:webshop" },
        target: "data:kunde",
        source: { file: FILE, range: range(57) },
      },
    ]);
  });

  test("reports a group-level consumer on the group", () => {
    const m = model(
      systems("plm", "erp"),
      masterData("material", { line: 3 }),
      group("material.konstruktion", { leading: "plm", consumers: ["erp"], line: 8 }),
    );
    expect(md003.check(m)).toEqual([
      {
        code: "C4V-MD-003",
        severity: "warning",
        params: { data: "data:material.konstruktion", consumer: "element:erp" },
        target: "data:material.konstruktion",
        source: { file: FILE, range: range(8) },
      },
    ]);
  });

  test("an interface carrying the whole object serves every group", () => {
    const m = model(
      systems("plm", "erp"),
      masterData("material"),
      group("material.konstruktion", { leading: "plm", consumers: ["erp"] }),
      iface("plm_erp", "plm", "erp", { carries: ["material"] }),
    );
    expect(md003.check(m)).toEqual([]);
  });

  test("an interface carrying a sibling group does not serve a group consumer", () => {
    const m = model(
      systems("plm", "erp", "mes"),
      masterData("material"),
      group("material.konstruktion", { leading: "plm" }),
      group("material.dispo", { leading: "erp", consumers: ["mes"] }),
      iface("erp_mes", "erp", "mes", { carries: ["material.konstruktion"] }),
    );
    expect(md003.check(m).map((d) => d.params)).toEqual([
      { data: "data:material.dispo", consumer: "element:mes" },
    ]);
  });

  test("an object-level consumer is served by an interface carrying any group", () => {
    const m = model(
      systems("erp", "webshop"),
      masterData("material", { consumers: ["webshop"] }),
      group("material.vertrieb", { leading: "erp" }),
      iface("erp_webshop", "erp", "webshop", { carries: ["material.vertrieb"] }),
    );
    expect(md003.check(m)).toEqual([]);
  });

  test("a manual interface counts as delivery (it is C4V-IF-002 instead)", () => {
    const m = model(
      systems("erp", "webshop"),
      masterData("preise", { leading: "erp", consumers: ["webshop"] }),
      iface("erp_webshop", "erp", "webshop", { protocol: "manual", carries: ["preise"] }),
    );
    expect(md003.check(m)).toEqual([]);
  });

  test("bidirectional interfaces deliver to the source; middleware receives what passes", () => {
    const m = model(
      systems("cad", "plm", "erp", "edi"),
      masterData("stueckliste", { leading: "plm", consumers: ["cad", "edi"] }),
      iface("cad_plm", "cad", "plm", { bidirectional: true, carries: ["stueckliste"] }),
      iface("plm_erp", "plm", "erp", { middleware: "edi", carries: ["stueckliste"] }),
    );
    expect(md003.check(m)).toEqual([]);
  });

  test("the source of a one-way interface does not receive", () => {
    const m = model(
      systems("erp", "mes"),
      masterData("arbeitsplan", { leading: "erp", consumers: ["mes"] }),
      iface("mes_erp", "mes", "erp", { carries: ["arbeitsplan"] }),
    );
    expect(md003.check(m).map((d) => d.params.consumer)).toEqual(["element:mes"]);
  });

  test("compares at system level: modules and containers collapse, assets stay themselves", () => {
    const m = model(
      systems("erp", "plm"),
      module("erp.pps"),
      asset("cnc_01", { kind: "machine" }),
      asset("cnc_02", { kind: "machine" }),
      masterData("arbeitsplan", { leading: "plm", consumers: ["erp.pps", "cnc_01", "cnc_02"] }),
      iface("plm_erp", "plm", "erp", { carries: ["arbeitsplan"] }),
      iface("plm_cnc", "plm", "cnc_01", { carries: ["arbeitsplan"] }),
    );
    expect(md003.check(m).map((d) => d.params.consumer)).toEqual(["element:cnc_02"]);
  });

  test("a consumer inside the leading system needs no interface", () => {
    const m = model(
      system("erp"),
      module("erp.pps"),
      masterData("arbeitsplan", { leading: "erp", consumers: ["erp.pps"] }),
    );
    expect(md003.check(m)).toEqual([]);
  });

  test("an unresolved consumer is left to C4V-REF-001", () => {
    const m = model(
      system("erp"),
      masterData("arbeitsplan", { leading: "erp", consumers: ["mse"] }),
    );
    expect(md003.check(m)).toEqual([]);
  });

  test("reports one finding per consumer, sorted by source", () => {
    const m = model(
      systems("erp", "crm", "webshop", "dms"),
      masterData("lieferant", { leading: "erp", consumers: ["webshop", "dms"], line: 77 }),
      masterData("kunde", { consumers: ["webshop"], line: 57 }),
      group("kunde.kontakt", { leading: "crm", consumers: ["erp"], line: 61 }),
    );
    expect(md003.check(m).map((d) => [d.target, d.params.consumer])).toEqual([
      ["data:kunde", "element:webshop"],
      ["data:kunde.kontakt", "element:erp"],
      ["data:lieferant", "element:dms"],
      ["data:lieferant", "element:webshop"],
    ]);
  });
});
