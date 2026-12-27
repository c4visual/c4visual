// What a printed code opens (#559), over REST on real git repositories.
import { contentIdOf } from "@c4visual/model";
import { describe, expect, test, vi } from "vitest";
import {
  call,
  commit,
  DOCUMENT,
  EINKAUF,
  einkauf,
  intoMain,
  linkTo,
  merge,
  propose,
  renameDocument,
  SCENARIO,
  type Started,
  scenario,
  TEXT_FILE,
  useApprovals,
  withSecond,
} from "./document-approvals-fixtures.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const { start } = useApprovals();

describe("a printed code", () => {
  const key = (id: string) => `document:einkauf.${id}`;
  const place = (ref: string, id: string, text: string) => ({
    ref,
    document: key(id),
    content: contentIdOf(text),
  });

  test("leads to today's document from every name it had", async () => {
    const s = await start();
    expect(await linkTo(s, DOCUMENT)).toEqual({
      main: place("main", "bestellen", "Alt.\n"),
      scenario: null,
    });
    await renameDocument(s, "main", "bestellen", "bestellung");
    await renameDocument(s, "main", "bestellung", "aufgeben");
    for (const id of ["bestellen", "bestellung", "aufgeben"]) {
      expect((await linkTo(s, key(id))).main, id).toEqual(place("main", "aufgeben", "Alt.\n"));
    }
    expect(await linkTo(s, key("nie_da"))).toEqual({ main: null, scenario: null });
    // Deleted: nothing is found, also under the old names.
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: 'department einkauf "E" { }\n' },
      {
        delete: [TEXT_FILE],
      },
    );
    expect((await linkTo(s, DOCUMENT)).main).toBeNull();
  });

  test("a new document under an old name is what the name says today", async () => {
    const s = await start();
    await renameDocument(s, "main", "bestellen", "bestellung");
    await commit(s, s.expert, "main", {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: "bestellung" })),
      "departments/einkauf/neu.md": "Neu.\n",
    });
    expect((await linkTo(s, DOCUMENT)).main).toEqual(place("main", "bestellen", "Neu.\n"));
  });

  test("printed from a scenario: there until the go-live, then on main; a scenario that is gone is none", async () => {
    const s = await start();
    await scenario(s);
    await commit(s, s.expert, SCENARIO, {
      [EINKAUF]: withSecond("neu", "neu.md"),
      "departments/einkauf/neu.md": "Fürs neue ERP.\n",
      [TEXT_FILE]: "Geändert.\n",
    });
    expect(await linkTo(s, key("neu"), "neues-erp")).toEqual({
      main: null,
      scenario: place(SCENARIO, "neu", "Fürs neue ERP.\n"),
    });
    expect(await linkTo(s, DOCUMENT, "neues-erp")).toEqual({
      main: place("main", "bestellen", "Alt.\n"),
      scenario: place(SCENARIO, "bestellen", "Geändert.\n"),
    });
    await intoMain(s, s.expert);
    expect((await linkTo(s, key("neu"), "neues-erp")).main).toEqual(
      place("main", "neu", "Fürs neue ERP.\n"),
    );
    expect((await linkTo(s, key("neu"), "nie-da")).scenario).toBeNull();
  });

  test("renamed in the scenario only: main's document under its old name", async () => {
    const s = await start();
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    await commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });
    expect(await linkTo(s, key("bestellung"), "neues-erp")).toEqual({
      main: place("main", "bestellen", "Alt.\n"),
      scenario: place(SCENARIO, "bestellung", "Alt.\n"),
    });
    await renameDocument(s, "main", "bestellen", "aufgeben");
    expect((await linkTo(s, key("bestellung"), "neues-erp")).main).toEqual(
      place("main", "aufgeben", "Alt.\n"),
    );
  });
});

describe("a printed code whose key stands for two documents", () => {
  const key = (id: string) => `document:einkauf.${id}`;
  /** On `ref`, the document gets another name, and its old one goes to a new document. */
  const replace = async (s: Started, ref: string, to: string) => {
    await renameDocument(s, ref, "bestellen", to);
    await commit(s, s.expert, ref, {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: to })),
      "departments/einkauf/neu.md": "Ganz neu.\n",
    });
  };

  test("the scenario gave the key to a new document: not main's old one", async () => {
    const s = await start();
    await scenario(s);
    await replace(s, SCENARIO, "bestellen_alt");
    await commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });
    const link = await linkTo(s, DOCUMENT, "neues-erp");
    expect(link.main).toBeNull();
    expect(link.scenario).toMatchObject({ content: contentIdOf("Ganz neu.\n") });
    expect((await linkTo(s, key("bestellen_alt"), "neues-erp")).main).toMatchObject({
      document: DOCUMENT,
    });
    // A sheet of main itself still means main's.
    expect((await linkTo(s, DOCUMENT)).main).toMatchObject({ content: contentIdOf("Alt.\n") });
    await intoMain(s, s.expert);
    expect((await linkTo(s, DOCUMENT, "neues-erp")).main).toMatchObject({
      content: contentIdOf("Ganz neu.\n"),
    });
  });

  test("main gave the key to a new document: the scenario's leads to the renamed one", async () => {
    const s = await start();
    await scenario(s);
    await replace(s, "main", "aufgeben");
    expect((await linkTo(s, DOCUMENT, "neues-erp")).main).toMatchObject({
      document: key("aufgeben"),
      content: contentIdOf("Alt.\n"),
    });
  });

  test("both sides renamed it, and main gave the old name away: still main's renamed one", async () => {
    const s = await start();
    const { number, head } = await propose(s, s.expert, s.expert, { "catalog/x.c4v": "// 1\n" });
    const renamed = await call(s, s.expert, "POST", `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: { upsert: [{ path: EINKAUF, content: einkauf({ id: "auf_main" }) }] },
      origin: "editor",
      renamedKeys: { [DOCUMENT]: key("auf_main") },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    await commit(s, s.expert, "main", { "catalog/stoerungen.md": "Inzwischen.\n" });
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "im_szenario");
    await merge(s, s.expert, number, (await s.workspace.resolve(`proposal/${number}`)) as string);
    await commit(s, s.expert, "main", {
      [EINKAUF]: withSecond("bestellen", "neu.md", einkauf({ id: "auf_main" })),
      "departments/einkauf/neu.md": "Etwas anderes.\n",
    });
    expect((await linkTo(s, key("im_szenario"), "neues-erp")).main).toMatchObject({
      document: key("auf_main"),
    });
  });

  test("a scenario that was given up still tells what it renamed", async () => {
    const s = await start();
    await scenario(s);
    await renameDocument(s, SCENARIO, "bestellen", "bestellung");
    const archived = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/archive");
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(await linkTo(s, key("bestellung"), "neues-erp")).toMatchObject({
      main: { document: DOCUMENT },
      scenario: null,
    });
  });
});
