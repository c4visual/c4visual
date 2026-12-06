// "Eigenes Unternehmen anlegen": the empty
// landscape's second action beside "Beispielunternehmen laden", for Experts and admins while
// `main` has no commit; its 520px dialog asks for the company name and commits the scaffold of
// `packages/engine` as the first commit through the editor's save route (`commitChanges`,
// `expectedParent: null`, origin `editor`): no new route, no new origin.

import type { RefInfo, UserRole } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  companyName,
  companyNameProblem,
  offersOwnStart,
  startProblem,
} from "../src/features/start/start-workspace";
import { ApiRequestError } from "../src/lib/api";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";

const START = "Eigenes Unternehmen anlegen";
const TITLE = "Eigenes Unternehmen anlegen?";
const startButton = () => screen.queryByRole("button", { name: START });

const MAIN: RefInfo[] = [refInfo("main", "main")];

interface Commit {
  readonly url: string;
  readonly body: {
    readonly expectedParent: unknown;
    readonly origin: string;
    readonly changes: { readonly upsert: { path: string; content: string }[] };
  };
}

/** An empty install whose `POST /api/v1/refs/main/commits` answers `answer`. */
function emptyInstall(answer: (request: ApiRequest) => Response, role: UserRole = "expert") {
  const commits: Commit[] = [];
  let done = false;
  return {
    commits,
    options: {
      session: session({ role }),
      get refs(): readonly RefInfo[] {
        return done ? MAIN : [];
      },
      workspace: "ref_not_found" as const,
      routes: (request: ApiRequest) => {
        if (request.method !== "POST" || request.url !== "/api/v1/refs/main/commits") {
          return undefined;
        }
        commits.push(request as unknown as Commit);
        const response = answer(request);
        done = response.status === 201;
        return response;
      },
    },
  };
}

const created = (): Response => json(201, { ref: "main", commit: "a".repeat(40), files: [] });

describe("the rules", () => {
  test("offered to Experts and admins while the ref list is known and has no main", () => {
    for (const role of ["expert", "admin"] as const) {
      expect(offersOwnStart(role, []), role).toBe(true);
      expect(offersOwnStart(role, [refInfo("demo/main", "demo")]), role).toBe(true);
      expect(offersOwnStart(role, REFS), role).toBe(false);
      expect(offersOwnStart(role, undefined), role).toBe(false);
    }
    for (const role of ["viewer", "keyuser", null, undefined] as const) {
      expect(offersOwnStart(role, []), String(role)).toBe(false);
    }
  });

  test("the name: one line, trimmed, not empty, at most a display name long", () => {
    expect(companyName("  Müller\n& Söhne\tGmbH ")).toBe("Müller & Söhne GmbH");
    expect(companyNameProblem("   ")).toBe("empty");
    expect(companyNameProblem("x".repeat(201))).toBe("tooLong");
    expect(companyNameProblem("ACME")).toBeUndefined();
  });

  test("the error note: main started meanwhile, the role, else failed", () => {
    expect(startProblem(new ApiRequestError("ref_changed", 409, "x"))).toBe(
      "explore.start.errors.started",
    );
    expect(startProblem(new ApiRequestError("forbidden", 403, "x"))).toBe(
      "explore.start.errors.forbidden",
    );
    for (const code of ["compile_errors", "invalid_changes", "network_error"] as const) {
      expect(startProblem(new ApiRequestError(code, 422, code)), code).toBe(
        "explore.start.errors.failed",
      );
    }
    expect(startProblem(new Error("boom"))).toBe("explore.start.errors.failed");
  });
});

describe("the empty landscape", () => {
  test("an admin gets it beside Beispielunternehmen laden; an Expert gets it alone", async () => {
    const admin = await renderApp(emptyInstall(created, "admin").options);
    const demo = await screen.findByRole("button", { name: "Beispielunternehmen laden" });
    const start = await screen.findByRole("button", { name: START });
    // Two secondary buttons in one row, the demo first.
    expect(demo.parentElement).toBe(start.parentElement);
    expect(demo.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(start.className).toContain("bg-surface");
    admin.unmount();

    await renderApp(emptyInstall(created).options);
    await screen.findByRole("button", { name: START });
    expect(screen.queryByRole("button", { name: "Beispielunternehmen laden" })).toBeNull();
  });

  test("viewers and KeyUsers do not get it, nor does a main with a commit", async () => {
    for (const role of ["viewer", "keyuser"] as const) {
      const app = await renderApp({
        session: session({ role }),
        refs: [],
        workspace: "ref_not_found",
      });
      await screen.findByText(/Für diesen Stand gibt es noch kein Modell/);
      expect(startButton(), role).toBeNull();
      app.unmount();
    }
    await renderApp({ session: session({ role: "expert" }), workspace: "ref_not_found" });
    await screen.findByText(/Für diesen Stand gibt es noch kein Modell/);
    expect(startButton()).toBeNull();
  });
});

describe("the dialog", () => {
  test("asks for the name and commits the scaffold as the first commit of main", async () => {
    const install = emptyInstall(created);
    const { user, router } = await renderApp({
      ...install.options,
      // A comparison picked on the ref shown names that ref: main opens without it.
      url: "/r/scenario%2Fx/landscape?compare=main",
    });
    await user.click(await screen.findByRole("button", { name: START }));
    const dialog = screen.getByRole("dialog", { name: TITLE });
    expect(dialog.className).toContain("w-[520px]");
    const name = within(dialog).getByRole("textbox", { name: "Name des Unternehmens" });
    // Nothing typed: the field says so, and nothing is sent.
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Geben Sie den Namen Ihres Unternehmens ein.",
    );
    expect(install.commits).toEqual([]);

    // The starter value stream is on by default.
    expect(
      within(dialog).getByRole("checkbox", { name: /Mit dem Wertstrom Order-to-Cash beginnen/ }),
    ).toHaveProperty("checked", true);
    await user.type(name, "Müller & Söhne GmbH");
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(install.commits).toHaveLength(1);
    const [commit] = install.commits;
    expect(commit?.body.expectedParent).toBeNull();
    expect(commit?.body.origin).toBe("editor");
    const files = new Map(commit?.body.changes.upsert.map(({ path, content }) => [path, content]));
    expect([...files.keys()]).toEqual([
      "c4visual.json",
      "catalog/organization.c4v",
      "catalog/systems.c4v",
      "catalog/value-streams.c4v",
      "departments/it/it.c4v",
    ]);
    expect(files.get("catalog/value-streams.c4v")).toContain(
      'valueStream order_to_cash "Order-to-Cash" {\n  stage anfrage "Anfrage"\n',
    );
    expect(JSON.parse(files.get("c4visual.json") ?? "")).toEqual({
      dslVersion: "0",
      defaultLocale: "de",
    });
    expect(files.get("catalog/organization.c4v")).toBe(
      "// Das Unternehmen mit seinen Gesellschaften und Standorten. Abteilungen deklarieren sich in departments/<id>/.\n\n" +
        'company mueller_soehne_gmbh "Müller & Söhne GmbH" {\n}\n',
    );
    // No error or warning: one info per stage no process stands on yet (C4V-VS-005).
    expect(
      (await compile(files)).diagnostics.filter((diagnostic) => diagnostic.code !== "C4V-VS-005"),
    ).toEqual([]);
    // The landscape of main.
    expect(currentPath(router)).toBe("/r/main/landscape");
    expect(router.state.location.search).toEqual({});
  });

  test("main started meanwhile: the error note, the dialog stays", async () => {
    const install = emptyInstall(() => apiErrorResponse(409, "ref_changed"));
    const { user } = await renderApp(install.options);
    await user.click(await screen.findByRole("button", { name: START }));
    const dialog = screen.getByRole("dialog", { name: TITLE });
    await user.type(within(dialog).getByRole("textbox"), "ACME");
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "main hat inzwischen einen ersten Stand. Laden Sie die Seite neu.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("in English: the texts and the workspace language", async () => {
    const install = emptyInstall(created);
    const { user } = await renderApp({ ...install.options, locale: "en" });
    await user.click(await screen.findByRole("button", { name: "Set up your own company" }));
    const dialog = screen.getByRole("dialog", { name: "Set up your own company?" });
    expect(
      within(dialog).getByText(
        "Creates the first state of main: c4visual.json, your company, a file for the systems, the department IT and, if you like, the value stream Order-to-Cash.",
      ),
    ).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: "Company name" }), "System");
    // Without the starter value stream: no value stream file.
    await user.click(
      within(dialog).getByRole("checkbox", { name: /Start with the value stream Order-to-Cash/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Set up" }));
    await waitFor(() => expect(install.commits).toHaveLength(1));
    const files = new Map(
      install.commits[0]?.body.changes.upsert.map(({ path, content }) => [path, content]),
    );
    expect(JSON.parse(files.get("c4visual.json") ?? "").defaultLocale).toBe("en");
    // A keyword falls back to the default name's identifier.
    expect(files.get("catalog/organization.c4v")).toContain('company my_company "System" {');
    expect(files.has("catalog/value-streams.c4v")).toBe(false);
  });
});
