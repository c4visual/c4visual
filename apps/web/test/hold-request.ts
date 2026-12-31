// Holds one request of the mocked API, as on a busy server: what a page shows
// while, say, the session reload behind a mutation has not answered yet.
import type { mockApi } from "./helpers";

/** A held `GET`: `requested` settles once the page asked for it, `release()` lets it answer. */
export interface HeldRequest {
  readonly requested: Promise<void>;
  readonly release: () => void;
}

/** From now on every `GET url` (or another `method`) waits until `release()`; earlier requests are not affected. */
export function holdRequest(
  fetchMock: ReturnType<typeof mockApi>["fetchMock"],
  url: string,
  method = "GET",
): HeldRequest {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let asked!: () => void;
  const requested = new Promise<void>((resolve) => {
    asked = resolve;
  });
  const answer = fetchMock.getMockImplementation();
  if (answer === undefined) throw new Error("fetch is not mocked");
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input) === url && (init?.method ?? "GET") === method) {
      asked();
      await released;
    }
    return answer(input, init);
  });
  return { requested, release };
}
