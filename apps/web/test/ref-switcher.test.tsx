import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { refDisplayKind, refDisplayName } from "../src/lib/refs";
import { currentPath, REFS, refInfo, renderApp } from "./helpers";

const COMMIT = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

async function openSwitcher(user: Awaited<ReturnType<typeof renderApp>>["user"], name: RegExp) {
  const trigger = screen.getByRole("button", { name });
  trigger.focus();
  await user.keyboard("{Enter}");
  return screen.findByRole("dialog", { name: /^(Stand wählen|Choose a ref)$/ });
}

/** The rows' own buttons: the ref names and kinds, as the popover lists them. */
function refRows(popover: HTMLElement): HTMLElement[] {
  return within(popover)
    .getAllByRole("button")
    .filter((button) => button.querySelector("b") !== null);
}

describe("ref switcher", () => {
  test.each([
    ["/r/main/landscape", "main", "Stand: main · Ist-Stand"],
    ["/r/scenario%2Ferp-2027/landscape", "scenario/erp-2027", "Stand: scenario/erp-2027 · Soll"],
    [
      "/r/snapshot%2Fist-2026-q4/capabilities",
      "snapshot/ist-2026-q4",
      "Stand: snapshot/ist-2026-q4 · Snapshot",
    ],
    [`/r/${COMMIT}/landscape`, "4b825dc", "Stand: 4b825dc · Commit"],
  ])("the ref in %s drives the switcher", async (url, name, label) => {
    await renderApp({ url });

    const trigger = screen.getByRole("button", { name: label });
    expect(trigger.querySelector("b")?.textContent).toBe(name);
  });

  test("lists the refs of the API in the design's groups, the current one marked", async () => {
    const { user, fetchMock } = await renderApp({ url: "/r/scenario%2Ferp-2027/landscape" });

    const popover = await openSwitcher(user, /^Stand: scenario\/erp-2027/);

    await within(popover).findByText("Szenarien");
    expect([...popover.querySelectorAll(".uppercase")].map((label) => label.textContent)).toEqual([
      "Ist-Stand",
      "Szenarien",
      "Snapshots",
    ]);
    const items = refRows(popover);
    expect(items.map((item) => item.textContent)).toEqual([
      "main · Ist-Stand",
      "scenario/erp-2027 · Soll",
      "snapshot/ist-2026-q4 · Snapshot",
    ]);
    expect(items.map((item) => item.getAttribute("aria-current"))).toEqual([null, "true", null]);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/v1/refs");
  });

  test("picking a ref opens the same page at that ref", async () => {
    const { user, router } = await renderApp({ url: "/r/main/process/order_to_cash" });

    const popover = await openSwitcher(user, /^Stand: main/);
    await user.click(await within(popover).findByRole("button", { name: /^snapshot/ }));

    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/snapshot%2Fist-2026-q4/process/order_to_cash"),
    );
    expect(
      screen.getByRole("button", { name: "Stand: snapshot/ist-2026-q4 · Snapshot" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Prozess-Journey");
  });

  test("picking a ref drops a direct comparison: it names the ref it was picked on", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/process/order_to_cash?compare=snapshot%2Fist-2026-q4",
    });
    expect(router.state.location.search).toEqual({ compare: "snapshot/ist-2026-q4" });

    const popover = await openSwitcher(user, /^Stand: main/);
    await user.click(await within(popover).findByRole("button", { name: /^scenario/ }));

    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/scenario%2Ferp-2027/process/order_to_cash"),
    );
    expect(router.state.location.search.compare).toBeUndefined();
    expect(router.state.location.href).not.toContain("compare");
  });

  test("picking a ref keeps the page's own search params, only the comparison goes", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/diagnostics?severity=error&compare=snapshot%2Fist-2026-q4",
    });
    expect(router.state.location.search).toEqual({
      severity: "error",
      compare: "snapshot/ist-2026-q4",
    });

    const popover = await openSwitcher(user, /^Stand: main/);
    await user.click(await within(popover).findByRole("button", { name: /^scenario/ }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/scenario%2Ferp-2027/diagnostics"));
    expect(router.state.location.search).toEqual({ severity: "error" });
    expect(router.state.location.href).not.toContain("compare");
  });

  test("says when the refs cannot be loaded", async () => {
    const { user } = await renderApp({ refs: 500, locale: "en" });

    const popover = await openSwitcher(user, /^Version: main/);

    expect(await within(popover).findByText("Versions could not be loaded")).toBeTruthy();
  });

  test("says when there are no refs yet", async () => {
    const { user } = await renderApp({ refs: [] });

    const popover = await openSwitcher(user, /^Stand: main/);

    expect(await within(popover).findByText("Noch keine Stände vorhanden")).toBeTruthy();
  });

  test("a proposal reads '#<n> · <title>' (RefInfo.proposal), an unregistered one by name", async () => {
    const refs = [
      ...REFS.slice(0, 2),
      { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Bonitätsprüfung" } },
      refInfo("proposal/neue-schnittstelle", "proposal"),
      REFS[2] ?? refInfo("snapshot/ist-2026-q4", "snapshot"),
    ];
    const { user } = await renderApp({ url: "/r/proposal%2F12/landscape", refs });

    const trigger = await screen.findByRole("button", { name: "Stand: #12 · Bonitätsprüfung" });
    expect(trigger.querySelector("b")?.textContent).toBe("#12");
    const popover = await openSwitcher(user, /^Stand: #12/);
    await within(popover).findByText("Vorschläge");
    const items = refRows(popover);
    expect(items.map((item) => item.textContent)).toEqual([
      "main · Ist-Stand",
      "scenario/erp-2027 · Soll",
      "snapshot/ist-2026-q4 · Snapshot",
      "#12 · Bonitätsprüfung",
      "proposal/neue-schnittstelle · Änderungsvorschlag",
    ]);
    expect(items[3]?.getAttribute("aria-current")).toBe("true");
  });

  test("display helpers", () => {
    expect(REFS.map((ref) => refDisplayKind(ref.name))).toEqual(["main", "scenario", "snapshot"]);
    expect(refDisplayKind("proposal/42")).toBe("proposal");
    expect(refDisplayKind(COMMIT)).toBe("commit");
    expect(refDisplayKind("feature/x")).toBeUndefined();
    expect(refDisplayName(COMMIT)).toBe("4b825dc");
    expect(refDisplayName("scenario/erp-2027")).toBe("scenario/erp-2027");
  });
});
