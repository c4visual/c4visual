import type { KnowledgeFile, KnowledgeFilesResponse } from "@c4visual/api-contract";
import { expect, test, vi } from "vitest";
import { FileQueue, type FileQueueApi, LIST_PAUSES } from "../src/features/knowledge/file-queue";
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
        open: { state: STATE, files: files.map((file) => ({ ...file })) },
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
/** The prepared state of {@link server}. */
const STATE = "one";
const queue = (api: FileQueueApi) => {
  waits.length = 0;
  const calls = vi.fn();
  return new FileQueue("s", api, calls, async (ms) => void waits.push(ms));
};

test("files go one after the other, and those of an earlier visit wait to be chosen again", async () => {
  const { api, log, by } = server(["a.pdf", "b.pdf", "c.pdf"]);
  const one = queue(api);
  one.add([blob("c.pdf"), blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "c.pdf"]));
  expect(by("b.pdf").status).toBe("waiting");
  one.add([blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "c.pdf", "b.pdf"]));
});

test("it waits for its turn and for the container", async () => {
  const answers = [refusal("knowledge_busy"), refusal("knowledge_no_container")];
  const { api, log } = server(["a.pdf"], answers);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  expect(waits).toEqual([5000, 10_000]);
  await vi.waitFor(() => expect(one.state).toMatchObject({ sending: null, wait: null }));
});

test("a file that breaks off three times is given up, and the next one goes", async () => {
  const { api, log } = server(["a.pdf", "b.pdf"], ["lost", "lost", "lost"]);
  const one = queue(api);
  one.add([blob("a.pdf"), blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf", "a.pdf", "b.pdf"]));
  expect(one.state.problems.get("a.pdf")).toBe("lost");
});

test("one that is too large says who does not let it through, and holds up nobody", async () => {
  const limits = { limit: "maxBytes", maxBytes: 1, maxFiles: 1 };
  const answers = [refusal("payload_too_large", limits), refusal("payload_too_large")];
  const { api, log } = server(["a.pdf", "b.pdf", "c.pdf"], answers);
  const one = queue(api);
  one.add([blob("a.pdf"), blob("b.pdf"), blob("c.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["c.pdf"]));
  expect([...one.state.problems]).toEqual([
    ["a.pdf", "too-large"],
    ["b.pdf", "proxy"],
  ]);
});

test("a file that must not be copied goes again only when somebody says so", async () => {
  const { api, log, by } = server(["a.pdf"], ["restricted"]);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(by("a.pdf").reason).toBe("restricted"));
  expect(log).toEqual(["a.pdf"]);
  one.again("a.pdf", { pictures: false, copyConfirmed: true });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf confirmed bare"]));
  await vi.waitFor(() => expect(by("a.pdf").status).toBe("read"));
  // And only once.
  expect(log).toHaveLength(2);
});

/** Lets the list of files fail so many times, with this error. */
const failing = (api: FileQueueApi, times: number, error: Error) => {
  const list = vi.spyOn(api, "list");
  for (let count = 0; count < times; count++) list.mockRejectedValueOnce(error);
  return list;
};

test("while the server does not say how far the files are, it is asked again with longer pauses", async () => {
  const { api, log } = server(["a.pdf"]);
  failing(api, 3, new Error("offline"));
  const seen: unknown[] = [];
  const one = new FileQueue(
    "s",
    api,
    () => seen.push(one.state.wait),
    async (ms) => {
      waits.push(ms);
    },
  );
  waits.length = 0;
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  expect(waits).toEqual(LIST_PAUSES.slice(0, 3));
  expect(seen).toContain("offline");
  expect(one.state).toMatchObject({ wait: null, stuck: false });
});

test("after that it says that it is stuck, keeps the files and goes on when somebody says so", async () => {
  const { api, log } = server(["a.pdf", "b.pdf"]);
  const list = failing(
    api,
    LIST_PAUSES.length + 1,
    new ApiRequestError("service_unavailable", 503, "x"),
  );
  const one = queue(api);
  one.add([blob("a.pdf"), blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.stuck).toBe(true));
  expect(list).toHaveBeenCalledTimes(LIST_PAUSES.length + 1);
  expect([log, one.state.wait, [...one.state.here]]).toEqual([[], null, ["a.pdf", "b.pdf"]]);
  one.goOn();
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "b.pdf"]));
  expect(one.state.stuck).toBe(false);
});

test("what the server refuses is not asked for again by itself", async () => {
  const { api } = server(["a.pdf"]);
  const list = failing(api, 1, new ApiRequestError("forbidden", 403, "x"));
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.stuck).toBe(true));
  expect(list).toHaveBeenCalledTimes(1);
  expect(waits).toEqual([]);
});

/** Another upload takes the place of the first one, with files of the same names. */
const replaced = (api: FileQueueApi) => {
  const plain = api.list;
  const now = { state: STATE };
  vi.spyOn(api, "list").mockImplementation(async (source) => {
    const { open, ...rest } = await plain(source);
    return { ...rest, open: open && { ...open, ...now } };
  });
  return now;
};

test("files never go into another prepared state that has some of the same name", async () => {
  const { api, log } = server(["a.pdf", "b.pdf"]);
  const now = replaced(api);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  // Somebody refused it in another window and brought new files in.
  now.state = "two";
  one.add([blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.here.size).toBe(0));
  expect(log).toEqual(["a.pdf"]);
  // Chosen for that one, they go, and at once.
  one.add([blob("b.pdf")], "two");
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "b.pdf"]));
});

test("that holds before the server has said once which state is prepared", async () => {
  const { api, log } = server(["a.pdf"]);
  const now = replaced(api);
  failing(api, 1, new ApiRequestError("forbidden", 403, "x"));
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.stuck).toBe(true));
  now.state = "two";
  one.goOn();
  await vi.waitFor(() => expect(one.state).toMatchObject({ stuck: false, prepared: STATE }));
  await vi.waitFor(() => expect(one.state.here.size).toBe(0));
  expect(log).toEqual([]);
});

/** Holds the first answer about the files back; `asOf`: what it says is that of the moment it was asked for, or of the one it comes. */
const holdFirst = (api: FileQueueApi, asOf: "asked" | "come") => {
  const { list } = api;
  const released = Promise.withResolvers<void>();
  const reached = Promise.withResolvers<void>();
  let first = true;
  api.list = async (source) => {
    if (!first) return list(source);
    first = false;
    const asked = await list(source);
    reached.resolve();
    await released.promise;
    return asOf === "asked" ? asked : list(source);
  };
  return { reached: reached.promise, release: released.resolve };
};

test("and when that first answer comes late", async () => {
  const { api, log } = server(["a.pdf"]);
  const now = replaced(api);
  const first = holdFirst(api, "come");
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  now.state = "two";
  first.release();
  await vi.waitFor(() => expect(one.state.here.size).toBe(0));
  expect(log).toEqual([]);
});

test("a late answer about the state before does not take away what was chosen for the new one", async () => {
  const { api, log } = server(["a.pdf"]);
  const now = replaced(api);
  const first = holdFirst(api, "asked");
  const steps: string[] = [];
  const { list, place } = api;
  api.list = (...args) => {
    steps.push("list");
    return list(...args);
  };
  api.place = (...args) => {
    steps.push("place");
    return place(...args);
  };
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await first.reached;
  now.state = "two";
  one.add([blob("a.pdf")], "two");
  first.release();
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  // The ids of the files are those of a new answer, not of the late one.
  expect(steps.slice(0, 3)).toEqual(["list", "list", "place"]);
});

test("files for another state take the place of those for the one before, and of what became of them", async () => {
  const { api, log, by } = server(["a.pdf", "b.pdf"], [refusal("payload_too_large")]);
  const now = replaced(api);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.problems.size).toBe(1));
  now.state = "two";
  one.add([blob("b.pdf")], "two");
  await vi.waitFor(() => expect(log).toEqual(["b.pdf"]));
  expect([[...one.state.here], one.state.problems.size]).toEqual([["b.pdf"], 0]);
  expect(by("a.pdf").status).toBe("waiting");
});

test("a refusal that comes after that is not said of the new file of the same name", async () => {
  const { api, log } = server(["a.pdf"]);
  const now = replaced(api);
  let refuse = () => {};
  vi.spyOn(api, "place").mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        refuse = () => reject(refusal("not_found"));
      }),
  );
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(api.place).toHaveBeenCalledTimes(1));
  now.state = "two";
  one.add([blob("a.pdf")], "two");
  refuse();
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  expect(one.state.problems.size).toBe(0);
});

test("a file the server refuses after it had to wait does not go on waiting", async () => {
  const { api } = server(["a.pdf"], [refusal("knowledge_busy"), refusal("payload_too_large")]);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.problems.get("a.pdf")).toBe("proxy"));
  await vi.waitFor(() => expect(one.state.wait).toBeNull());
});

test("what went wrong with a file is forgotten once it is left out", async () => {
  const { api } = server(["a.pdf"], [refusal("payload_too_large")]);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.problems.size).toBe(1));
  one.leaveOut("a.pdf");
  expect([one.state.problems.size, one.state.here.size]).toEqual([0, 1]);
});

test("a file that is left out is not sent any more, also when somebody had asked for it once more", async () => {
  const { api, log, by } = server(
    ["a.pdf", "b.pdf"],
    [refusal("internal_error"), refusal("internal_error")],
  );
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.problems.size).toBe(1));
  one.again("a.pdf", { pictures: true, copyConfirmed: false });
  await vi.waitFor(() => expect(one.state.problems.size).toBe(1));
  Object.assign(by("a.pdf"), { status: "left-out" });
  one.leaveOut("a.pdf");
  one.add([blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(by("b.pdf").status).toBe("read"));
  expect(log).toEqual(["b.pdf"]);
  // Asked for once more after that, it goes.
  one.again("a.pdf", { pictures: true, copyConfirmed: false });
  await vi.waitFor(() => expect(log).toEqual(["b.pdf", "a.pdf"]));
});
