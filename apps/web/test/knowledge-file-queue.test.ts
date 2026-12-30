import type { KnowledgeFile, KnowledgeFilesResponse } from "@c4visual/api-contract";
import { expect, test, vi } from "vitest";
import { FileQueue, type FileQueueApi, LIST_PAUSES } from "../src/features/knowledge/file-queue";
import { ApiRequestError } from "../src/lib/api";

/** All of them are as large, whatever is in them. */
const blob = (name: string, content = "x") => Object.assign(new Blob([content]), { name });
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
      bytes: 1,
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
  one.again("a.pdf", { pictures: false, copyConfirmed: true, leftOut: false });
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
  one.again("a.pdf", { pictures: true, leftOut: false });
  await vi.waitFor(() => expect(one.state.problems.size).toBe(1));
  Object.assign(by("a.pdf"), { status: "left-out" });
  one.leaveOut("a.pdf");
  one.add([blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(by("b.pdf").status).toBe("read"));
  expect(log).toEqual(["b.pdf"]);
  // Asked for once more after that, it goes.
  one.again("a.pdf", { pictures: true, leftOut: true });
  await vi.waitFor(() => expect(log).toEqual(["b.pdf", "a.pdf"]));
});

/** Holds back the first answer of `step`; `sent` are the files whose bytes went off. */
const held = (api: FileQueueApi, step: "list" | "place" | "isLost") => {
  const [asked, released] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const sent: Blob[] = [];
  let first = true;
  const hold = async (at: typeof step) => {
    if (at !== step || !first) return;
    first = false;
    asked.resolve();
    await released.promise;
  };
  const { list, place, isLost } = api;
  api.list = async (...args) => {
    const answer = await list(...args);
    await hold("list");
    return answer;
  };
  api.place = async (...args) => {
    const answer = await place(...args);
    await hold("place");
    return answer;
  };
  api.isLost = async (at, file) => {
    sent.push(file);
    await hold("isLost");
    return isLost(at, file);
  };
  return { asked: asked.promise, release: released.resolve, sent };
};
/** The queue has nothing more to do. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 5));

test.each(["list", "place"] as const)(
  "a file that is left out while the answer to %s is on its way is not sent, and the next one goes",
  async (step) => {
    const { api, by } = server(["a.pdf", "b.pdf"]);
    const { asked, release, sent } = held(api, step);
    const [a, b] = [blob("a.pdf"), blob("b.pdf")];
    const one = queue(api);
    one.add([a, b], STATE);
    await asked;
    Object.assign(by("a.pdf"), { status: "left-out" });
    one.leaveOut("a.pdf");
    release();
    await vi.waitFor(() => expect(by("b.pdf").status).toBe("read"));
    await quiet();
    expect(sent).toEqual([b]);
    expect([by("a.pdf").status, one.state.problems.size]).toEqual(["left-out", 0]);
    // Somebody wants it after all: right after that, and with what they say now.
    one.again("a.pdf", { pictures: false, leftOut: true });
    await vi.waitFor(() => expect(sent).toEqual([b, a]));
  },
);

test.each(["list", "place"] as const)(
  "once the queue was stopped nothing is sent, also when the answer to %s comes after that",
  async (step) => {
    const { api } = server(["a.pdf"]);
    const { asked, release, sent } = held(api, step);
    const one = queue(api);
    one.add([blob("a.pdf")], STATE);
    await asked;
    one.stop();
    release();
    await quiet();
    expect(sent).toEqual([]);
    expect(one.state).toMatchObject({ sending: null, wait: null });
  },
);

test.each(["place", "isLost"] as const)(
  "another file of the same name chosen while the first waits for %s is the one that is read in the end",
  async (step) => {
    const { api, by } = server(["a.pdf"]);
    const { asked, release, sent } = held(api, step);
    const fresh = blob("a.pdf", "y");
    const one = queue(api);
    one.add([blob("a.pdf")], STATE);
    await asked;
    one.add([fresh], STATE);
    release();
    await vi.waitFor(() => expect(sent.at(-1)).toBe(fresh));
    await quiet();
    // Once, and the confirmation that was for the other file does not hold for it.
    expect(sent.filter((file) => file === fresh)).toHaveLength(1);
    expect(by("a.pdf").status).toBe("read");
  },
);

test("the same file chosen once more is not sent twice", async () => {
  const { api, log } = server(["a.pdf", "b.pdf"]);
  const { asked, release } = held(api, "isLost");
  const same = () => Object.assign(blob("a.pdf"), { lastModified: 7 });
  const one = queue(api);
  one.add([same()], STATE);
  await asked;
  // Whoever chooses what is missing takes the whole folder.
  one.add([same(), blob("b.pdf")], STATE);
  release();
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "b.pdf"]));
  await quiet();
  expect(log).toHaveLength(2);
});

test("a confirmation to copy a file does not hold for another one of its name", async () => {
  const { api, log, by } = server(["a.pdf"]);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  Object.assign(by("a.pdf"), { copyConfirmed: true });
  one.add([blob("a.pdf", "y")], STATE);
  // Also when the page hands on what stands at the row of the file before.
  one.again("a.pdf", { pictures: true, copyConfirmed: true, leftOut: false });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf"]));
});

test("what somebody asks for while a file is on its way is done after it", async () => {
  const { api, log } = server(["a.pdf"]);
  const { asked, release } = held(api, "isLost");
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await asked;
  one.again("a.pdf", { pictures: false, leftOut: false });
  release();
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf bare"]));
});

test("the server hears whether the file was left out when it was asked for", async () => {
  const { api, by } = server(["a.pdf"]);
  const place = vi.spyOn(api, "place");
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(by("a.pdf").status).toBe("read"));
  Object.assign(by("a.pdf"), { status: "left-out" });
  one.leaveOut("a.pdf");
  one.again("a.pdf", { pictures: true, leftOut: true });
  await vi.waitFor(() => expect(place).toHaveBeenCalledTimes(2));
  expect(place.mock.calls.map(([, , { leftOut }]) => leftOut)).toEqual([false, true]);
});

test.each([
  ["place", "conflict"],
  ["isLost", "conflict"],
  ["isLost", "not_found"],
] as const)(
  "a file that somebody left out in another window is no mistake: %s is refused with %s, and the list says why",
  async (step, code) => {
    const { api, by } = server(["a.pdf"]);
    vi.spyOn(api, step).mockImplementationOnce(async () => {
      Object.assign(by("a.pdf"), { status: "left-out" });
      throw refusal(code);
    });
    const one = queue(api);
    one.add([blob("a.pdf")], STATE);
    await vi.waitFor(() => expect(by("a.pdf").status).toBe("left-out"));
    await quiet();
    expect([one.state.problems.size, one.state.sending]).toEqual([0, null]);
  },
);

test("a server that refuses for ever is not asked for ever", async () => {
  const { api } = server(["a.pdf"]);
  const place = vi.spyOn(api, "place").mockRejectedValue(refusal("conflict"));
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.problems.get("a.pdf")).toBe("other"));
  expect(place).toHaveBeenCalledTimes(3);
});

test("what was asked for before the file was left out in another window does not bring it back", async () => {
  const { api, log, by } = server(["a.pdf"], [refusal("internal_error")]);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.problems.size).toBe(1));
  // It waits for its turn, and meanwhile the other window leaves it out.
  vi.spyOn(api, "place").mockImplementationOnce(async () => {
    Object.assign(by("a.pdf"), { status: "left-out" });
    throw refusal("knowledge_busy");
  });
  one.again("a.pdf", { pictures: true, leftOut: false });
  await quiet();
  expect([log, one.state.pending.size]).toEqual([[], 0]);
  // Whoever sees that it is left out and wants it after all gets it.
  one.again("a.pdf", { pictures: true, leftOut: true });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
});

test("asked for once more while it is on its way with the same choice, a file is not sent twice", async () => {
  const { api, log } = server(["a.pdf"]);
  const { asked, release } = held(api, "isLost");
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await asked;
  one.again("a.pdf", { pictures: true, leftOut: false });
  release();
  await quiet();
  expect(log).toEqual(["a.pdf"]);
});

test("a file that waits to take the place of one that was read is named as waiting", async () => {
  const { api, by } = server(["a.pdf"]);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(by("a.pdf").status).toBe("read"));
  await quiet();
  expect(one.state.pending.size).toBe(0);
  const { asked, release } = held(api, "place");
  one.add([blob("a.pdf", "y")], STATE);
  expect([...one.state.pending]).toEqual([["a.pdf", "compared"]]);
  await asked;
  expect([...one.state.pending]).toEqual([["a.pdf", "other"]]);
  release();
  await vi.waitFor(() => expect(one.state.pending.size).toBe(0));
});

test("a file that was wanted after all and broke off is not brought back when it is left out a second time", async () => {
  const { api, log, by } = server(["a.pdf"], ["lost"]);
  Object.assign(by("a.pdf"), { status: "left-out" });
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await quiet();
  expect(log).toEqual([]);
  const { list } = api;
  api.list = async (...args) => {
    const answer = await list(...args);
    // The other window, once this one has seen that the file broke off.
    if (log.length === 1 && by("a.pdf").status === "failed")
      Object.assign(by("a.pdf"), { status: "left-out" });
    return answer;
  };
  const place = vi.spyOn(api, "place");
  one.again("a.pdf", { pictures: true, leftOut: true });
  await vi.waitFor(() => expect(place).toHaveBeenCalledTimes(2));
  expect(place.mock.calls.map(([, , { leftOut }]) => leftOut)).toEqual([true, false]);
});

test.each(["list", "place"] as const)(
  "a file that was asked for once more and is left out before the answer to %s waits for nothing any more",
  async (step) => {
    const { api, by } = server(["a.pdf"]);
    const one = queue(api);
    one.add([blob("a.pdf")], STATE);
    await vi.waitFor(() => expect(by("a.pdf").status).toBe("read"));
    await quiet();
    const { asked, release } = held(api, step);
    one.again("a.pdf", { pictures: false, leftOut: false });
    await asked;
    expect(one.state.pending.size).toBe(1);
    Object.assign(by("a.pdf"), { status: "left-out" });
    one.leaveOut("a.pdf");
    release();
    await quiet();
    expect([one.state.pending.size, one.state.sending, one.state.wait]).toEqual([0, null, null]);
  },
);

test("a confirmation for the file before does not come back by leaving the other one out and asking for it", async () => {
  const { api, log, by } = server(["a.pdf"]);
  const one = queue(api);
  one.add([blob("a.pdf")], STATE);
  await vi.waitFor(() => expect(by("a.pdf").status).toBe("read"));
  await quiet();
  Object.assign(by("a.pdf"), { copyConfirmed: true });
  const { asked, release } = held(api, "place");
  one.add([blob("a.pdf", "y")], STATE);
  await asked;
  Object.assign(by("a.pdf"), { status: "left-out" });
  one.leaveOut("a.pdf");
  release();
  await quiet();
  log.length = 0;
  one.again("a.pdf", { pictures: true, leftOut: true });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  // Said of this one, once it has been looked at, it holds.
  await quiet();
  one.again("a.pdf", { pictures: true, copyConfirmed: true, leftOut: false });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf confirmed"]));
});

const at = (content: string, lastModified: number) =>
  new File([content], "a.pdf", { lastModified });
/** A server that has read `a.pdf`, and the page that sent it. */
async function withRead(content = "x") {
  const all = server(["a.pdf"]);
  const one = queue(all.api);
  one.add([at(content, 7)], STATE);
  await vi.waitFor(() => expect(all.by("a.pdf").status).toBe("read"));
  await quiet();
  return { ...all, one };
}

test("of two files with the same name, size and time the one chosen last is sent, and it alone", async () => {
  const { api } = server(["a.pdf"]);
  const { asked, release, sent } = held(api, "list");
  const one = queue(api);
  one.add([at("old", 7)], STATE);
  await asked;
  const fresh = at("new", 7);
  one.add([fresh], STATE);
  release();
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  await quiet();
  expect(sent.map((file) => file === fresh)).toEqual([true]);
});

test("the same file with another day on the disk is not sent twice", async () => {
  const { one, log } = await withRead();
  one.add([at("x", 8)], STATE);
  await quiet();
  expect([log, one.state.pending.size]).toEqual([["a.pdf"], 0]);
});

test("a file, another one and the first again: the first stands, and nothing is sent twice", async () => {
  const { one, log } = await withRead();
  for (const content of ["x", "y", "x"]) one.add([at(content, 7)], STATE);
  await quiet();
  expect(log).toEqual(["a.pdf"]);
});

test("a difference far behind the beginning is found", async () => {
  const large = "x".repeat(5 * 2 ** 20);
  const { one, log } = await withRead(`${large}1`);
  one.add([at(`${large}2`, 7)], STATE);
  await vi.waitFor(() => expect(log).toHaveLength(2));
});

test("a file that was changed on the disk since cannot be read any more: the one chosen after it is another one", async () => {
  const { api, log } = server(["a.pdf"]);
  const one = queue(api);
  const old = at("x", 7);
  one.add([old], STATE);
  await vi.waitFor(() => expect(log).toHaveLength(1));
  await quiet();
  old.slice = () => {
    throw new DOMException("changed", "NotReadableError");
  };
  one.add([at("x", 8)], STATE);
  await vi.waitFor(() => expect(log).toHaveLength(2));
});

test("one that is left out while it is compared stays left out", async () => {
  const { api, one, log, by } = await withRead();
  one.add([at("y", 7)], STATE);
  Object.assign(by("a.pdf"), { status: "left-out" });
  one.leaveOut("a.pdf");
  await quiet();
  expect(log).toEqual(["a.pdf"]);
  // Asked for after that, it is the one chosen last.
  const isLost = vi.spyOn(api, "isLost");
  one.again("a.pdf", { leftOut: true });
  await vi.waitFor(() => expect(isLost).toHaveBeenCalledTimes(1));
  expect(await isLost.mock.calls[0]?.[1].text()).toBe("y");
});

test("a confirmation goes along when the file breaks off, and to no other one", async () => {
  const { api, log, by } = server(["a.pdf"], ["restricted", "lost", "read"]);
  const one = queue(api);
  one.add([at("x", 7)], STATE);
  await vi.waitFor(() => expect(by("a.pdf").reason).toBe("restricted"));
  await quiet();
  one.again("a.pdf", { copyConfirmed: true, leftOut: false });
  await vi.waitFor(() => expect(by("a.pdf").status).toBe("read"));
  expect(log).toEqual(["a.pdf", "a.pdf confirmed", "a.pdf confirmed"]);
  await quiet();
  // The same one keeps it, also with another day.
  one.add([at("x", 9)], STATE);
  await quiet();
  one.again("a.pdf", { pictures: false, leftOut: false });
  await vi.waitFor(() => expect(log.at(-1)).toBe("a.pdf confirmed bare"));
  await quiet();
  one.add([at("y", 9)], STATE);
  await vi.waitFor(() => expect(log).toHaveLength(5));
  expect(log.at(-1)).toBe("a.pdf");
});

test("a file the server has already is not named among those that were not sent", async () => {
  const { api, by } = server(["a.pdf", "b.pdf"]);
  Object.assign(by("a.pdf"), { status: "read" });
  vi.spyOn(api, "place").mockImplementation(async () => {
    vi.spyOn(api, "list").mockResolvedValue({ open: null } as KnowledgeFilesResponse);
    throw refusal("knowledge_busy");
  });
  const one = queue(api);
  one.add([blob("a.pdf"), blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(one.state.unsent).toEqual(["b.pdf"]));
});

test("after the page was loaded again what the server says of the name confirms nothing", async () => {
  const { api, log, by } = server(["a.pdf"]);
  const confirmed = { copyConfirmed: true, restricted: true };
  Object.assign(by("a.pdf"), { status: "failed", reason: "needed-again", ...confirmed });
  const one = queue(api);
  one.add([at("x", 7)], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  await quiet();
  one.again("a.pdf", { pictures: false, leftOut: false });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf bare"]));
});

test("without pictures stays so when the file breaks off, although the one that was read has some", async () => {
  const { one, log, api, by } = await withRead();
  const { isLost } = api;
  let breaks = true;
  api.isLost = async (...args) => {
    if (!breaks) return isLost(...args);
    breaks = false;
    // The one before is there again, with its pictures.
    Object.assign(by("a.pdf"), { status: "read", reason: "needed-again", pictures: true });
    return true;
  };
  const { place } = api;
  const waiting: unknown[] = [];
  api.place = async (...args) => {
    waiting.push(one.state.pending.get("a.pdf"));
    return place(...args);
  };
  one.again("a.pdf", { pictures: false, leftOut: false });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "a.pdf bare", "a.pdf bare"]));
  // It is no other file, also not after it broke off.
  expect(waiting).toEqual(["again", "again"]);
  await vi.waitFor(() => expect(one.state.pending.size).toBe(0));
});

test("a read file that is chosen after the page was loaded again: another size goes at once, the same one only when the person says so", async () => {
  const { api, log, by } = server(["a.pdf", "b.pdf"]);
  for (const name of ["a.pdf", "b.pdf"]) Object.assign(by(name), { status: "read" });
  const one = queue(api);
  one.add([blob("a.pdf", "longer"), blob("b.pdf")], STATE);
  await vi.waitFor(() => expect(log).toEqual(["a.pdf"]));
  await vi.waitFor(() => expect([...one.state.unsure]).toEqual(["b.pdf"]));
  await quiet();
  expect(log).toEqual(["a.pdf"]);
  one.again("b.pdf", { leftOut: false });
  await vi.waitFor(() => expect(log).toEqual(["a.pdf", "b.pdf"]));
  await quiet();
  expect(one.state.unsure.size).toBe(0);
});

test("a replacement that breaks off for good waits until the person decides", async () => {
  const { one, api, by } = await withRead();
  vi.spyOn(api, "isLost").mockImplementation(async () => {
    Object.assign(by("a.pdf"), { status: "read", reason: "needed-again" });
    return true;
  });
  one.add([at("other", 7)], STATE);
  await vi.waitFor(() => expect(one.state.problems.get("a.pdf")).toBe("lost"));
  expect([...one.state.pending]).toEqual([["a.pdf", "other"]]);
  one.takeBack("a.pdf");
  await quiet();
  expect([one.state.pending.size, one.state.here.size]).toEqual([0, 0]);
});

test("what was read stays when the person takes the next one back, also one that waits or was refused", async () => {
  const { api, log, one } = await withRead();
  const place = vi.spyOn(api, "place").mockRejectedValue(refusal("payload_too_large"));
  one.add([at("other", 7)], STATE);
  await vi.waitFor(() => expect(one.state.problems.size).toBe(1));
  expect([...one.state.pending]).toEqual([["a.pdf", "other"]]);
  one.takeBack("a.pdf");
  expect(one.state).toMatchObject({ pending: new Map(), problems: new Map(), here: new Set() });
  place.mockRestore();
  one.goOn();
  await quiet();
  expect(log).toEqual(["a.pdf"]);
});

test("taken back while it asks for a place, a file is not sent; and the same file can be read once more later", async () => {
  const { api, one, log } = await withRead();
  const { asked, release, sent } = held(api, "place");
  one.again("a.pdf", { pictures: false, leftOut: false });
  await asked;
  one.takeBack("a.pdf");
  release();
  await quiet();
  expect([sent, one.state.pending.size, one.state.here.size]).toEqual([[], 0, 1]);
  one.again("a.pdf", { leftOut: false });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  // It was asked for without them last.
  expect(log.at(-1)).toBe("a.pdf bare");
});

test("what was read stays also when the person says so while the two files are still being compared", async () => {
  const { one, log, by } = await withRead();
  one.add([at("y", 7)], STATE);
  expect([...one.state.pending]).toEqual([["a.pdf", "compared"]]);
  one.takeBack("a.pdf");
  expect(one.state.pending.size).toBe(0);
  await quiet();
  expect([log, by("a.pdf").status]).toEqual([["a.pdf"], "read"]);
});

test("what broke off in another window is not sent from this one, and bars nothing here", async () => {
  const { one, log, by } = await withRead();
  Object.assign(by("a.pdf"), { status: "read", reason: "needed-again" });
  one.goOn();
  await quiet();
  expect([log, one.state.pending.size]).toEqual([["a.pdf"], 0]);
});

test("a queue that got stuck while its file was read sends it again once it goes on, unless the person keeps the one before", async () => {
  for (const isKept of [false, true]) {
    const { api, one, log, by } = await withRead();
    const { isLost, list } = api;
    api.isLost = async () => {
      Object.assign(by("a.pdf"), { status: "read", reason: "needed-again" });
      api.list = async () => {
        throw new ApiRequestError("forbidden", 403, "x");
      };
      return false;
    };
    one.again("a.pdf", { pictures: false, leftOut: false });
    await vi.waitFor(() => expect(one.state.stuck).toBe(true));
    Object.assign(api, { isLost, list });
    if (isKept) one.takeBack("a.pdf");
    one.goOn();
    await quiet();
    expect(log).toEqual(["a.pdf", "a.pdf bare", ...(isKept ? [] : ["a.pdf bare"])]);
  }
});

test("files that wait while the state is used or refused somewhere else are named", async () => {
  const { api, one, by } = await withRead();
  vi.spyOn(api, "place").mockImplementation(async () => {
    vi.spyOn(api, "list").mockResolvedValue({ open: null } as KnowledgeFilesResponse);
    throw refusal("knowledge_busy");
  });
  one.add([at("other", 7)], STATE);
  await vi.waitFor(() => expect(one.state.unsent).toEqual(["a.pdf"]));
  expect([one.state.here.size, by("a.pdf").status]).toEqual([0, "read"]);
});
