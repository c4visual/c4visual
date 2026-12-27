// The approval of a text as a proposal has it (ADR-0049 §7, ADR-0051), over REST on real git repositories.
import { describe, expect, test, vi } from "vitest";
import {
  call,
  commit,
  DOCUMENT,
  EINKAUF,
  einkauf,
  propose,
  TEXT_FILE,
  textAt,
  useApprovals,
  versionsAt,
} from "./document-approvals-fixtures.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const { start } = useApprovals();

describe("the approval in a proposal", () => {
  test("a text main has word for word by now has main's approval", async () => {
    const s = await start();
    const { number } = await propose(s, s.expert, s.expert, { [TEXT_FILE]: "Gleich.\n" });
    const ref = `proposal/${number}`;
    expect((await textAt(s, ref)).approval).toBeNull();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n" });
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "approved", commit: given });
  });

  test("none of its own versions is approved, and it names the branch it is for", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Danach.\n" });
    const { number, head } = await propose(s, s.expert, s.expert, {
      [TEXT_FILE]: "Freigegeben.\n",
    });
    const more = await call(s, s.expert, "POST", `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: { upsert: [{ path: TEXT_FILE, content: "Zuletzt.\n" }] },
      origin: "editor",
    });
    expect(more.status, JSON.stringify(more.body)).toBe(200);
    const { versions } = await versionsAt(s, `proposal/${number}`);
    expect(versions.map(({ approval }) => approval?.state ?? null)).toEqual([
      null,
      null,
      "taken-over",
      "approved",
      "taken-over",
    ]);
    expect((await textAt(s, `proposal/${number}`)).target).toBe("main");
    expect((await textAt(s, "main")).target).toBeNull();
  });

  test("facts follow a process main renamed after the proposal was made", async () => {
    const s = await start();
    const { number } = await propose(s, s.expert, s.expert, { "catalog/stoerungen.md": "Neu.\n" });
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ process: "beschaffung" }) },
      {
        renamedKeys: { "process:p2p": "process:beschaffung" },
      },
    );
    expect((await textAt(s, "main")).basis).toMatchObject([{ target: "process:beschaffung" }]);
    expect((await textAt(s, `proposal/${number}`)).basis).toMatchObject([
      { target: "process:p2p", step: "bestellen" },
    ]);
  });

  test("a text it changes has none, also when it brings back an approved one", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Danach.\n" });
    const { number } = await propose(s, s.expert, s.expert, { [TEXT_FILE]: "Freigegeben.\n" });
    const ref = `proposal/${number}`;
    expect(await textAt(s, ref)).toMatchObject({ approval: null, basis: [] });
    const { versions } = await versionsAt(s, ref);
    expect(versions.map(({ approval }) => approval?.state ?? null)).toEqual([
      null,
      "taken-over",
      "approved",
      "taken-over",
    ]);
  });

  test("every other text has the one of the version the proposal is for", async () => {
    const s = await start();
    const { number } = await propose(s, s.expert, s.expert, { "catalog/stoerungen.md": "Neu.\n" });
    const ref = `proposal/${number}`;
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "taken-over", person: null });
    // The same text let in again on main by the department, after the proposal was made.
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Kurz anders.\n" });
    const again = await commit(s, s.both, "main", { [TEXT_FILE]: "Alt.\n" });
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "approved", commit: again });
    // main has another text by now: the proposal's own is still the one of its start.
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Ganz anders.\n" });
    expect((await textAt(s, ref)).approval).toMatchObject({ state: "taken-over", person: null });
    expect((await textAt(s, ref, "document:stoerungen")).approval).toBeNull();
  });

  test("a document it only renames keeps its approval", async () => {
    const s = await start();
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Freigegeben.\n" });
    const { number, head } = await propose(s, s.expert, s.expert, {
      "catalog/stoerungen.md": "Neu.\n",
    });
    const ref = `proposal/${number}`;
    const renamed = await call(s, s.expert, "POST", `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: { upsert: [{ path: EINKAUF, content: einkauf({ id: "bestellung" }) }] },
      origin: "editor",
      renamedKeys: { [DOCUMENT]: "document:einkauf.bestellung" },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const { approval, basis } = await textAt(s, ref, "document:einkauf.bestellung");
    expect(approval).toMatchObject({ state: "approved", commit: given });
    expect(basis).toMatchObject([{ target: "process:p2p", step: "bestellen" }]);
  });
});
