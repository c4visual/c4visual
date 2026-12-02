import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, MAIN_COMMIT } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

const keys = (outcome: { json: { items: { key: string }[] } }) =>
  outcome.json.items.map((item) => item.key);

describe("search_elements", () => {
  test("finds Stammdaten ignoring case and umlauts, exact matches first", async () => {
    for (const query of ["Stückliste", "stueckliste", "STUECKLISTE"]) {
      const outcome = await session.call("search_elements", { query });
      expect(outcome.isError).toBe(false);
      expect(keys(outcome).slice(0, 3)).toEqual([
        "data:stueckliste",
        "data:stueckliste.fertigung",
        "data:stueckliste.konstruktion",
      ]);
      expect(outcome.json.items[0]).toEqual({
        key: "data:stueckliste",
        kind: "masterData",
        name: "Stückliste",
      });
    }
  });

  test("answers which ref and commit it read", async () => {
    const outcome = await session.call("search_elements", { query: "erp" });
    expect(outcome.json).toMatchObject({ ref: "main", commit: MAIN_COMMIT });
    expect(keys(outcome)[0]).toBe("element:erp");
  });

  test("all words must match", async () => {
    const outcome = await session.call("search_elements", { query: "erp vertrieb" });
    expect(keys(outcome)).toContain("element:erp.vertrieb");
    expect(keys(outcome)).not.toContain("element:crm");
    const none = await session.call("search_elements", { query: "erp quantencomputer" });
    expect(none.json).toMatchObject({ total: 0, items: [] });
  });

  test("filters by kind", async () => {
    const outcome = await session.call("search_elements", { kinds: ["system"], limit: 50 });
    expect(outcome.json.total).toBe(12);
    expect(outcome.json.items.every((item: { kind: string }) => item.kind === "system")).toBe(true);
    expect(keys(outcome)).toContain("element:speditionsportal");
  });

  test("lists the shadow IT with local: true", async () => {
    const outcome = await session.call("search_elements", { local: true });
    expect(outcome.json.items).toEqual([
      {
        key: "element:einkauf.lieferantenbewertung",
        kind: "system",
        name: "Lieferantenbewertung.xlsx",
        local: true,
      },
      {
        key: "element:produktion.schichtplan",
        kind: "system",
        name: "Schichtplan.xlsx",
        local: true,
      },
      {
        key: "interface:einkauf.erp_bewertung",
        kind: "interface",
        name: "Umsätze je Lieferant",
        local: true,
      },
    ]);
  });

  test("filters by the department whose folder declares the element", async () => {
    const byId = await session.call("search_elements", { department: "einkauf", limit: 50 });
    const byKey = await session.call("search_elements", { department: "org:einkauf", limit: 50 });
    expect(byKey.json).toEqual(byId.json);
    expect(keys(byId)).toEqual([
      "element:einkauf.lieferantenbewertung",
      "interface:einkauf.erp_bewertung",
      "org:einkauf",
      "process:p2p",
      "role:einkauf.einkaeufer",
    ]);
    const unknown = await session.call("search_elements", { department: "marketing" });
    expect(unknown.json.error.code).toBe("not_found");
  });

  test("paginates deterministically with nextCursor", async () => {
    const all = await session.call("search_elements", { limit: 50 });
    const total: number = all.json.total;
    expect(total).toBeGreaterThan(100);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await session.call("search_elements", {
        limit: 50,
        ...(cursor === undefined ? {} : { cursor }),
      });
      expect(page.json.total).toBe(total);
      seen.push(...keys(page));
      cursor = page.json.nextCursor;
    } while (cursor !== undefined);
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
    expect(seen.slice(0, 50)).toEqual(keys(all));
  });

  test("rejects a cursor it did not issue", async () => {
    for (const cursor of ["abc", "-1", "99999"]) {
      const outcome = await session.call("search_elements", { cursor });
      expect(outcome.json.error.code).toBe("invalid_cursor");
    }
  });

  test("an alias finds its KPI, after an exact name", async () => {
    const english = await session.call("search_elements", { query: "net sales" });
    expect(english.json.items).toEqual([
      { key: "measure:nettoumsatz", kind: "measure", name: "Nettoumsatz" },
    ]);
    // "Umsatz" is Vertrieb's KPI by name and Nettoumsatz's alias: the name ranks first.
    const umsatz = await session.call("search_elements", { query: "Umsatz", kinds: ["measure"] });
    expect(keys(umsatz).slice(0, 2)).toEqual(["measure:umsatz", "measure:nettoumsatz"]);
    // Aliases of data and fields too.
    const debitor = await session.call("search_elements", { query: "debitor" });
    expect(keys(debitor)).toEqual(["data:kunde", "field:kunde.nummer"]);
    const fields = await session.call("search_elements", { kinds: ["field"], query: "nettowert" });
    expect(keys(fields)).toEqual(["field:rechnung.nettowert", "field:rechnungsposition.nettowert"]);
  });

  test("rejects an unknown kind", async () => {
    const outcome = await session.call("search_elements", { kinds: ["spaceship"] });
    expect(outcome.isError).toBe(true);
  });

  test("finds schemas, tables and columns by their physical names, also qualified, and a table by its dbt model", async () => {
    expect(keys(await session.call("search_elements", { query: "RECHNUNGSPOS" }))[0]).toBe(
      "schema:erp_dbo.rechnungsposition",
    );
    expect(keys(await session.call("search_elements", { query: "RECHNUNGSPOS.NETTO" }))).toEqual([
      "schema:erp_dbo.rechnungsposition.nettowert",
    ]);
    expect(keys(await session.call("search_elements", { query: "ERPDB.report" }))[0]).toBe(
      "schema:erp_report",
    );
    expect(keys(await session.call("search_elements", { query: "fct_umsatz" }))).toEqual([
      "schema:erp_report.umsatz",
    ]);
    const columns = await session.call("search_elements", { query: "netto", kinds: ["column"] });
    expect(keys(columns)).toEqual([
      "schema:erp_dbo.rechnungsposition.nettowert",
      "schema:erp_report.umsatz.nettowert",
      "schema:erp_report.umsatz_tag.nettowert",
    ]);
  });
});
