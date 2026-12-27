// What reading and saving Word files (#564, #621) do when the server is busy, the session ends or the import is gone: which
// request is sent again, how often, and that a row leaves the table only when the server says that it was proposed.
import type { SaveWordImportRequest, SaveWordImportResponse } from "@c4visual/api-contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, test, vi } from "vitest";
import { BUSY_RETRIES } from "../src/features/word-import/requests";
import { useWordImport } from "../src/features/word-import/use-word-import";
import { apiErrorResponse, json } from "./helpers";
import { holds, macrotask } from "./settle";

const uuid = (group: number, index: number) =>
  `00000000-0000-4000-${8000 + group}-${String(index).padStart(12, "0")}`;
const importId = (index: number) => uuid(1, index);
const fileId = (index: number) => uuid(0, index);

const missing = () => apiErrorResponse(404, "word_import_not_found");
const busy = () => apiErrorResponse(503, "service_unavailable");
const conflict = () => apiErrorResponse(409, "conflict");
const ended = () => apiErrorResponse(401, "unauthenticated");

type Answer = Response | "ok";
const answerOf = (answer: Partial<SaveWordImportResponse>): Response =>
  json(200, { proposals: [], unchanged: [], refused: [], waiting: [], ...answer });

interface Server {
  /** The answer to the n-th read, from 1; `ok`: the file is read. */
  readonly read?: (call: number, name: string) => Answer | Promise<Answer>;
  /** The answer to the n-th save; `ok`: all of it is proposal 41. */
  readonly save?: (call: number, files: string[]) => Answer | Promise<Answer>;
  /** The files that are still in the import; `null`: it is gone. */
  readonly left?: () => string[] | null;
  /** The files that proposal 41 holds. */
  readonly held?: () => string[];
  /** Before the import is opened. */
  readonly opening?: Promise<void>;
}

/** The hook on a server that answers so; `waits`: how often it waited before it sent something again. */
function start(server: Server = {}) {
  const calls: string[] = [];
  const saves: string[][] = [];
  let opened = 0;
  let reads = 0;
  let files = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.replace("/api/v1/word-imports", "").replace(/^\/[0-9a-f-]{36}/, "/:id");
    const call = `${init.method} ${path}`;
    calls.push(call);
    init.signal?.throwIfAborted();
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const of = { createdAt: "2026-12-27T08:00:00Z", expiresAt: "2026-12-28T07:00:00Z" };
    switch (call) {
      case "POST ": {
        await server.opening;
        opened += 1;
        return json(201, { id: importId(opened), ...of, files: [] });
      }
      case "POST /:id/files": {
        reads += 1;
        const answer = (await server.read?.(reads, body.name)) ?? "ok";
        if (answer !== "ok") return answer;
        files += 1;
        const { name } = body;
        const read = { id: fileId(files), name, bytes: 1, pictures: [], lost: [] };
        return json(201, { ...read, markdown: "x\n" });
      }
      case "POST /:id/proposals": {
        const sent = (body as SaveWordImportRequest).files.map(({ file }) => file);
        saves.push(sent);
        const answer = (await server.save?.(saves.length, sent)) ?? "ok";
        if (answer !== "ok") return answer;
        return answerOf({ proposals: [{ number: 41, title: "A", files: sent }] });
      }
      case "GET /:id/proposals": {
        const held = server.held?.() ?? [];
        const proposals = held.length === 0 ? [] : [{ number: 41, title: "A", files: held }];
        return json(200, { proposals });
      }
      case "GET /:id": {
        const left = server.left?.() ?? null;
        if (left === null) return missing();
        const there = left.map((id) => ({ id, name: "x", bytes: 1, pictures: [], lost: [] }));
        return json(200, { id: importId(1), ...of, files: there });
      }
      case "DELETE /:id":
        return new Response(null, { status: 204 });
      default:
        // The proposals and versions are asked for anew after a save.
        return apiErrorResponse(404, "not_found");
    }
  });
  const wait = vi.fn(async () => {});
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result: hook, unmount } = renderHook(() => useWordImport({ wait }), { wrapper });
  const states = () => hook.current.rows.map(({ fileName, state }) => `${fileName} ${state}`);
  const add = (...names: string[]) =>
    act(() =>
      hook.current.add(
        names.map((name) => new File([name], name)),
        "org:lager",
      ),
    );
  const areRead = () => holds(() => hook.current.rows.every(({ state }) => state === "ready"));
  const save = () =>
    act(() =>
      hook.current.save({
        target: "main",
        base: "2".repeat(40),
        locale: "de",
        files: hook.current.rows.flatMap(({ file, value }) =>
          file === undefined
            ? []
            : [
                {
                  file: file.id,
                  name: value.name,
                  kind: "work_instruction" as const,
                  department: "org:lager" as const,
                },
              ],
        ),
      }),
    );
  const count = (call: string) => calls.filter((one) => one === call).length;
  return { hook, unmount, wait, saves, states, add, areRead, save, count, opened: () => opened };
}

describe("reading", () => {
  test("a server that reads another file is asked again until it takes this one", async () => {
    const work = start({ read: (call) => (call <= 2 ? busy() : "ok") });
    work.add("A.docx");
    await work.areRead();
    expect(work.count("POST /:id/files")).toBe(3);
    expect(work.wait).toHaveBeenCalledTimes(2);
  });

  test("it gives up after the limit, and the next file has its own tries", async () => {
    const work = start({ read: (_, name) => (name === "A.docx" ? busy() : "ok") });
    work.add("A.docx", "B.docx");
    await holds(() => work.states().join() === "A.docx failed,B.docx ready");
    expect(work.hook.current.rows[0]?.problem).toEqual({ key: "wordImport.errors.unavailable" });
    expect(work.wait).toHaveBeenCalledTimes(BUSY_RETRIES);
    expect(work.count("POST /:id/files")).toBe(BUSY_RETRIES + 2);
  });

  test("an ended session stops it, and it goes on when the person comes back", async () => {
    let isOver = true;
    const work = start({ read: (call) => (call > 1 && isOver ? ended() : "ok") });
    work.add("A.docx", "B.docx", "C.docx");
    await holds(() => work.hook.current.problem !== undefined);
    expect(work.hook.current.problem).toEqual({ key: "wordImport.save.sessionEnded" });
    expect(work.states()).toEqual(["A.docx ready", "B.docx waiting", "C.docx waiting"]);
    expect(work.count("POST /:id/files")).toBe(2);
    isOver = false;
    act(() => void globalThis.dispatchEvent(new Event("focus")));
    await work.areRead();
    expect(work.hook.current.problem).toBeUndefined();
    expect(work.opened()).toBe(1);
  });

  test("an import that is gone meanwhile is opened anew, with the files it had", async () => {
    const work = start({ read: (call) => (call === 2 ? missing() : "ok") });
    work.add("A.docx", "B.docx");
    await holds(() => work.opened() === 2);
    await work.areRead();
    expect(work.count("POST /:id/files")).toBe(4);
    expect(work.hook.current.importId).toBe(importId(2));
    expect(work.hook.current.problem).toEqual({ key: "wordImport.save.again" });
  });

  test("leaving while the import is opened leaves none behind", async () => {
    let answer = () => {};
    const opening = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const work = start({ opening });
    work.add("A.docx", "B.docx");
    await holds(() => work.count("POST ") === 1);
    act(() => work.hook.current.discard());
    work.unmount();
    answer();
    await holds(() => work.count("DELETE /:id") === 1);
    expect(work.opened()).toBe(1);
    expect(work.count("POST /:id/files")).toBe(0);
  });
});

describe("a page that stays after its import was discarded (a sign-out that did not work)", () => {
  test("goes on reading where it stopped, into a new import", async () => {
    let answer = () => {};
    const second = new Promise<Answer>((resolve) => {
      answer = () => resolve("ok");
    });
    let isGone = false;
    const work = start({
      read: (call) => (call === 2 ? second : isGone && call === 3 ? missing() : "ok"),
    });
    work.add("A.docx", "B.docx", "C.docx");
    await holds(() => work.count("POST /:id/files") === 2);
    act(() => work.hook.current.discard());
    isGone = true;
    answer();
    await holds(() => work.count("DELETE /:id") === 1);
    await holds(() => work.states().join() !== "A.docx ready,B.docx reading,C.docx waiting");
    act(() => work.hook.current.resume());
    await holds(() => work.opened() === 2);
    await work.areRead();
    expect(work.states()).toEqual(["A.docx ready", "B.docx ready", "C.docx ready"]);
  });

  test("still hears what became of the files it was sending, and sends none twice", async () => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const work = start({ save: () => answered.then((): Answer => "ok") });
    work.add("A.docx");
    await work.areRead();
    const saved = work.save();
    await holds(() => work.saves.length === 1);
    act(() => work.hook.current.discard());
    answer();
    await saved;
    expect(work.hook.current.rows).toEqual([]);
    expect(work.hook.current.saving).toBeUndefined();
    expect(work.saves).toHaveLength(1);
  });
});

describe("saving", () => {
  test("while the server still saves, the request is sent again", async () => {
    const work = start({ save: (call) => (call === 1 ? conflict() : "ok") });
    work.add("A.docx");
    await work.areRead();
    await work.save();
    expect(work.saves).toEqual([[fileId(1)], [fileId(1)]]);
    expect(work.wait).toHaveBeenCalledTimes(1);
    expect(work.hook.current.rows).toEqual([]);
    expect(work.hook.current.sent).toEqual({ id: importId(1), proposals: [41], unchanged: 0 });
  });

  test("it gives up after the limit and keeps the rows", async () => {
    const work = start({ save: conflict });
    work.add("A.docx");
    await work.areRead();
    await work.save();
    expect(work.saves).toHaveLength(BUSY_RETRIES + 1);
    expect(work.hook.current.problem).toEqual({ key: "wordImport.errors.conflict" });
    expect(work.states()).toEqual(["A.docx ready"]);
    expect(work.hook.current.saving).toBeUndefined();
  });

  test("a lost answer: only once the server is done with the first request is it asked what became of the files", async () => {
    const lost = () => new Response("Bad gateway", { status: 502 });
    const work = start({
      save: (call) => (call === 1 ? lost() : call <= 3 ? conflict() : missing()),
      left: () => null,
      held: () => [fileId(1), fileId(2)],
    });
    work.add("A.docx", "B.docx");
    await work.areRead();
    await work.save();
    expect(work.wait).toHaveBeenCalledTimes(2);
    expect(work.count("GET /:id/proposals")).toBe(1);
    expect(work.hook.current.rows).toEqual([]);
    expect(work.hook.current.problem).toBeUndefined();
    expect(work.hook.current.sent).toEqual({ id: importId(1), proposals: [41], unchanged: 0 });
  });

  test("two lost answers in a row stop it, and nothing leaves the table", async () => {
    const work = start({
      save: () => {
        throw new TypeError("connection lost");
      },
    });
    work.add("A.docx");
    await work.areRead();
    await work.save();
    expect(work.saves).toHaveLength(2);
    expect(work.hook.current.problem).toEqual({ key: "wordImport.save.network" });
    expect(work.states()).toEqual(["A.docx ready"]);
    expect(work.hook.current.sent).toBeUndefined();
  });

  test("an import that is gone: what a proposal holds leaves the table, the rest is read again", async () => {
    const work = start({ save: missing, held: () => [fileId(1)] });
    work.add("A.docx", "B.docx");
    await work.areRead();
    await work.save();
    await work.areRead();
    expect(work.states()).toEqual(["B.docx ready"]);
    expect(work.opened()).toBe(2);
    expect(work.hook.current.problem).toEqual({ key: "wordImport.save.again" });
    expect(work.hook.current.sent?.proposals).toEqual([41]);
  });

  test("what the same click had proposed before the import was gone is still announced", async () => {
    const work = start({
      save: (call, [first, second]) =>
        call === 1
          ? answerOf({
              proposals: [{ number: 41, title: "A", files: [first as string] }],
              waiting: [second as string],
            })
          : missing(),
      held: () => [fileId(1)],
    });
    work.add("A.docx", "B.docx");
    await work.areRead();
    await work.save();
    await work.areRead();
    expect(work.states()).toEqual(["B.docx ready"]);
    expect(work.hook.current.sent?.proposals).toEqual([41]);
  });

  test("a file that is in neither is read into the same import, after the others were sent", async () => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const work = start({
      save: (call) => (call === 1 ? missing() : answered.then((): Answer => "ok")),
      left: () => [fileId(2)],
    });
    work.add("A.docx", "B.docx");
    await work.areRead();
    const saved = work.save();
    await holds(() => work.saves.length === 2);
    // Coming back to the tab does not start it earlier.
    act(() => void globalThis.dispatchEvent(new Event("focus")));
    for (let turn = 0; turn < 3; turn++) await macrotask();
    expect(work.count("POST /:id/files")).toBe(2);
    answer();
    await saved;
    expect(work.saves).toEqual([[fileId(1), fileId(2)], [fileId(2)]]);
    await work.areRead();
    expect(work.states()).toEqual(["A.docx ready"]);
  });

  test("a file whose text the document has already leaves the table and is counted", async () => {
    const work = start({
      save: (call, files) =>
        call === 1
          ? answerOf({ unchanged: files.slice(0, 1), waiting: files.slice(1) })
          : answerOf({ unchanged: files }),
    });
    work.add("A.docx", "B.docx");
    await work.areRead();
    await work.save();
    expect(work.hook.current.rows).toEqual([]);
    expect(work.hook.current.sent).toEqual({ id: importId(1), proposals: [], unchanged: 2 });
  });

  test("an answer that settles nothing stops it", async () => {
    const work = start({ save: (_, files) => answerOf({ waiting: files }) });
    work.add("A.docx");
    await work.areRead();
    await work.save();
    expect(work.saves).toHaveLength(1);
    expect(work.hook.current.problem).toEqual({ key: "wordImport.save.failed" });
    expect(work.states()).toEqual(["A.docx ready"]);
  });
});
