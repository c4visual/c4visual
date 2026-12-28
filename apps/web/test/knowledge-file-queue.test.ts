import type { KnowledgeFile, KnowledgeFilesResponse } from "@c4visual/api-contract";
import { expect, test, vi } from "vitest";
import { FileQueue, type FileQueueApi } from "../src/features/knowledge/file-queue";
import { ApiRequestError } from "../src/lib/api";

const blob = (name: string) => Object.assign(new Blob(["x"]), { name });
const refusal = (code: ApiRequestError["code"], details?: unknown) =>
  new ApiRequestError(code, 409, code, details);

/** A server with these files, that reads what it gets; `answers` come first, one for each place that is asked for. */
function server(
  names: readonly string[],
  answers: (Error | "lost" | "read" | "restricted")[] = [],
) {
  const files = names.map(
    (name): Partial<KnowledgeFile> & Pick<KnowledgeFile, "name" | "status"> => ({
      ...{ id: name, name, status: "waiting", reason: null, pictures: true, copyConfirmed: false },
    }),
  );
  const log: string[] = [];
  const by = (name: string) => files.find((file) => file.name === name) as (typeof files)[number];
  let next: "lost" | "read" | "restricted" = "read";
  const api: FileQueueApi = {
    list: async () =>
      ({
        open: { files: files.map((file) => ({ ...file })) },
      }) as unknown as KnowledgeFilesResponse,
    place: async (_source, id, body) => {
      const answer = answers.shift() ?? "read";
      if (answer instanceof Error) throw answer;
      next = answer;
      log.push(`${id}${body.copyConfirmed ? " confirmed" : ""}${body.pictures ? "" : " bare"}`);
      return id;
    },
    isLost: async (id) => {
      const file = by(id);
      if (next === "lost") Object.assign(file, { status: "failed", reason: "needed-again" });
      else if (next === "restricted")
        Object.assign(file, { status: "failed", reason: "restricted" });
      else Object.assign(file, { status: "read", reason: null });
      return next === "lost";
    },
  };
  return { api, log, by };
}

const waits: number[] = [];
const queue = (api: FileQueueApi) => {
  waits.length = 0;
  const calls = vi.fn();
  return new FileQueue("s", api, calls, async (ms) => void waits.push(ms));
};

test("files go one after the other, and those of an earlier visit wait to be chosen again", async () => {
  const { api, log, by } = server(["a.pdf", "b.pdf", "c.pdf"]);
  const one = queue(api);
  one.add([blob("c.pdf"), blob("a.pdf")]);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "c.pdf"]));
  expect(by("b.pdf").status).toBe("waiting");
  one.add([blob("b.pdf")]);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "c.pdf", "b.pdf"]));
});

test("it waits for its turn and for the container", async () => {
  const answers = [refusal("knowledge_busy"), refusal("knowledge_no_container")];
  const { api, log } = server(["a.pdf"], answers);
  const one = queue(api);
  one.add([blob("a.pdf")]);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  expect(waits).toEqual([5000, 10_000]);
  await vi.waitFor(() => expect(one.state).toMatchObject({ sending: null, wait: null }));
});

test("a file that breaks off three times is given up, and the next one goes", async () => {
  const { api, log } = server(["a.pdf", "b.pdf"], ["lost", "lost", "lost"]);
  const one = queue(api);
  one.add([blob("a.pdf"), blob("b.pdf")]);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf", "a.pdf", "b.pdf"]));
  expect(one.state.problems.get("a.pdf")).toBe("lost");
});

test("one that is too large says who does not let it through, and holds up nobody", async () => {
  const limits = { limit: "maxBytes", maxBytes: 1, maxFiles: 1 };
  const answers = [refusal("payload_too_large", limits), refusal("payload_too_large")];
  const { api, log } = server(["a.pdf", "b.pdf", "c.pdf"], answers);
  const one = queue(api);
  one.add([blob("a.pdf"), blob("b.pdf"), blob("c.pdf")]);
  await vi.waitFor(() => expect(log).toEqual(["c.pdf"]));
  expect([...one.state.problems]).toEqual([
    ["a.pdf", "too-large"],
    ["b.pdf", "proxy"],
  ]);
});

test("a file that must not be copied goes again only when somebody says so", async () => {
  const { api, log, by } = server(["a.pdf"], ["restricted"]);
  const one = queue(api);
  one.add([blob("a.pdf")]);
  await vi.waitFor(() => expect(by("a.pdf").reason).toBe("restricted"));
  expect(log).toEqual(["a.pdf"]);
  one.again("a.pdf", { pictures: false, copyConfirmed: true });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf confirmed bare"]));
  await vi.waitFor(() => expect(by("a.pdf").status).toBe("read"));
  // And only once.
  expect(log).toHaveLength(2);
});
