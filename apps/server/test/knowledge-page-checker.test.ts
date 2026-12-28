import { expect, test } from "vitest";
import { PageChecker } from "../src/knowledge/page-checker.ts";

// The real worker thread. A text that keeps the parser busy ends its worker, and the next page gets a new one.
const SLOW = { text: `${"*a **b ".repeat(3000)}${"c** d*".repeat(3000)}` };
const GOOD = { text: "# Titel" };

test("a page that takes too long is given up, and the others are checked up to the first problem", async () => {
  const checker = new PageChecker({ limitMs: 150 });
  try {
    expect(await checker.check([GOOD, SLOW, { text: "[x](javascript:1)" }, GOOD])).toEqual([
      { pictures: [] },
      null,
      { pictures: [], problem: { code: "markdown-link", line: 1 } },
    ]);
    // No further than the caller lets it.
    expect(await checker.check([SLOW, GOOD], 1)).toEqual([null]);
  } finally {
    await checker.close();
  }
  await expect(checker.check([GOOD])).rejects.toThrow("closed");
});

test("a worker that ended between two pages is replaced", async () => {
  const checker = new PageChecker();
  try {
    await checker.check([GOOD]);
    const worker = await (
      checker as unknown as { worker: Promise<{ terminate(): Promise<number> }> }
    ).worker;
    await worker.terminate();
    expect(await checker.check([GOOD])).toEqual([{ pictures: [] }]);
  } finally {
    await checker.close();
  }
});
