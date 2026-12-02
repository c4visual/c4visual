import { afterEach, expect, test, vi } from "vitest";
import { InterviewSubmissionRecovery } from "../src/ai/interview-submission-recovery.ts";
import { eventually, useTestServer } from "./helpers.ts";

const startServer = useTestServer();

afterEach(() => {
  vi.restoreAllMocks();
});

test("the submission recovery runs only once the app is ready, then on its interval", async () => {
  const run = vi.spyOn(InterviewSubmissionRecovery.prototype, "run").mockResolvedValue(0);
  const { app } = await startServer({ deps: { submissionRecoveryIntervalMs: 5 } });
  // Built but not ready (main.ts migrates the database in between): many intervals pass.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(run).not.toHaveBeenCalled();
  await app.ready();
  expect(run).toHaveBeenCalled();
  const ready = run.mock.calls.length;
  await eventually(() => run.mock.calls.length > ready);
  await app.close();
  const closed = run.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(run.mock.calls.length).toBe(closed);
});
