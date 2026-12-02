import type { TestProject } from "vitest/node";
import buildBundles from "./bundle.setup.ts";
import migrateDatabase from "./database.setup.ts";

/**
 * The global setups, at the same time: they are independent, and Vitest would run them one after
 * the other, a few seconds each before the first test file starts on a busy machine.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const results = await Promise.allSettled([buildBundles(project), migrateDatabase(project)]);
  const teardowns = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  const teardown = async () => {
    await Promise.all(teardowns.map((run) => run()));
  };
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    await teardown();
    throw failed.reason;
  }
  return teardown;
}
