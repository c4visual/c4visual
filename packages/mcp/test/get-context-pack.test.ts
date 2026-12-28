import {
  contextPack,
  contextPackChunk,
  contextPackChunkJson,
  contextPackJson,
  contextPackMarkdown,
} from "@c4visual/context-pack";
import { GetContextPackOutputSchema } from "@c4visual/mcp";
import type { CompanyModel } from "@c4visual/model";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, exampleContext, MAIN_COMMIT } from "./helpers";

// get_context_pack (ADR-0013 update 2026-11-28): the AI context pack of
// `packages/context-pack`, the whole pack or one chunk. The example is compiled once for the file
// before the first test: no test gets a higher timeout.
let model: CompanyModel;
beforeAll(async () => {
  ({ model } = await compiledExample());
});

const session = await connect();
afterAll(() => session.close());

describe("get_context_pack", () => {
  test("returns the whole pack as Markdown in the user's language, the same bytes as the package", async () => {
    const outcome = await session.call("get_context_pack", {});
    expect(outcome.isError, outcome.text).toBe(false);
    const json = GetContextPackOutputSchema.parse(outcome.json);
    expect(json).toMatchObject({
      ref: "main",
      commit: MAIN_COMMIT,
      locale: "en",
      format: "markdown",
    });
    expect(json).not.toHaveProperty("chunk");
    const expected = contextPack(model, { locale: "en", commit: MAIN_COMMIT });
    expect(json.text).toBe(contextPackMarkdown(expected));
    // A second call answers the same bytes.
    const again = await session.call("get_context_pack", {});
    expect(GetContextPackOutputSchema.parse(again.json).text).toBe(json.text);
  });

  test("returns the whole pack as JSON in the asked language", async () => {
    const outcome = await session.call("get_context_pack", { format: "json", locale: "de" });
    const json = GetContextPackOutputSchema.parse(outcome.json);
    expect(json).toMatchObject({ locale: "de", format: "json" });
    expect(json.text).toBe(
      contextPackJson(contextPack(model, { locale: "de", commit: MAIN_COMMIT })),
    );
    expect(JSON.parse(json.text).chunks[0].id).toBe("header");
  });

  test("returns one chunk by its key, by an id and the header", async () => {
    const pack = contextPack(model, { locale: "en", commit: MAIN_COMMIT });
    const byKey = GetContextPackOutputSchema.parse(
      (await session.call("get_context_pack", { chunk: "measure:nettoumsatz" })).json,
    );
    const chunk = contextPackChunk(pack, "measure:nettoumsatz");
    expect(byKey).toMatchObject({ chunk: "measure:nettoumsatz", format: "markdown" });
    expect(byKey.text).toBe(chunk?.markdown);
    expect(byKey.text).toMatch(/^## KPI: Nettoumsatz\n/);
    const byId = GetContextPackOutputSchema.parse(
      (await session.call("get_context_pack", { chunk: "kunde", format: "json" })).json,
    );
    const kunde = contextPackChunk(pack, "data:kunde");
    if (kunde === undefined) throw new Error("no chunk data:kunde");
    expect(byId).toMatchObject({ chunk: "data:kunde", format: "json" });
    expect(byId.text).toBe(contextPackChunkJson(kunde));
    const header = GetContextPackOutputSchema.parse(
      (await session.call("get_context_pack", { chunk: "header" })).json,
    );
    expect(header.text).toMatch(/^# Business data model: Muster Fertigung GmbH\n/);
  });

  test("returns a physical chunk by its id: the FROM and JOIN lines for SQL", async () => {
    const id = "physical:data:rechnungsposition@element:erp";
    const outcome = await session.call("get_context_pack", { chunk: id, locale: "de" });
    const json = GetContextPackOutputSchema.parse(outcome.json);
    const chunk = contextPackChunk(contextPack(model, { locale: "de", commit: MAIN_COMMIT }), id);
    expect(json).toMatchObject({ chunk: id, format: "markdown" });
    expect(json.text).toBe(chunk?.markdown);
    expect(json.text).toMatch(/^## Physische Tabellen: Rechnungsposition · ERP\n/);
    expect(json.text).toContain(
      "LEFT JOIN ERPDB.report.DIM_KUNDE d1 ON f.KUNDE_KEY = d1.KUNDE_KEY -- ",
    );
  });

  test("an element without a chunk is not_found, in the user's language; another kind is wrong_kind", async () => {
    const none = await session.call("get_context_pack", { chunk: "angebot" });
    expect(none.isError).toBe(true);
    expect(none.json.error).toEqual({
      code: "not_found",
      message:
        '"data:angebot" has no chunk in the context pack: there are chunks for the header, master data, facts (transaction data with fields), KPIs, per fact and system the physical tables (physical:<fact>@<system>), and the list of documents (documents).',
    });
    const german = await connect(exampleContext({ locale: "de" }));
    const localized = await german.call("get_context_pack", { chunk: "angebot" });
    const pack = await german.call("get_context_pack", { chunk: "nettoumsatz" });
    await german.close();
    expect(localized.json.error.message).toMatch(/^„data:angebot“ hat keinen Abschnitt/);
    expect(GetContextPackOutputSchema.parse(pack.json)).toMatchObject({ locale: "de" });
    const wrong = await session.call("get_context_pack", { chunk: "data:kunde.kontakt" });
    expect(wrong.json.error.code).toBe("wrong_kind");
    const unknown = await session.call("get_context_pack", { chunk: "nichtda" });
    expect(unknown.json.error.code).toBe("not_found");
  });
});
