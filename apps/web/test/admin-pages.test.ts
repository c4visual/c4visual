import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ADMIN_PAGES } from "../src/components/shell/navigation";

// The tabs of the Administration and the command palette read one list (#761): a page that has a route but no entry would
// be in neither.
test("every route of the Administration is in the list of its pages", () => {
  const routes = readdirSync(join(import.meta.dirname, "../src/routes"))
    .map((file) => /^admin\.(.+)\.tsx$/.exec(file)?.[1])
    .filter((name) => name !== undefined && name !== "index")
    .map((name) => `/admin/${name?.replaceAll(".", "/")}`);
  expect(routes.length).toBeGreaterThan(10);
  expect(ADMIN_PAGES.map((page) => page.to).sort()).toEqual(routes.sort());
});
