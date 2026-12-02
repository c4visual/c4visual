// The landscape while its view is computed: the layout of a large company takes seconds.
// The page says how long it has been at it, keeps the filters in reach, and gives up a view that
// nobody waits for any more.

import type { ViewGraph } from "@c4visual/views";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ComputingStatus } from "../src/features/views/view-frame";
import { viewWorker } from "../src/features/views/worker/client";
import { createI18n } from "../src/i18n";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { renderApp } from "./helpers";
import { shown, viewsSettled } from "./settle";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

/** The status "Ansicht wird berechnet …" inside `container`, or null. */
function computing(container: HTMLElement): HTMLElement | null {
  return (
    within(container)
      .queryAllByRole("status")
      .find((status) => status.textContent?.startsWith("Ansicht wird berechnet …")) ?? null
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("“Ansicht wird berechnet …” counts the seconds", () => {
  test("from the third second on, in a part screen readers do not hear", () => {
    vi.useFakeTimers();
    render(
      <I18nextProvider i18n={createI18n("de")}>
        <ComputingStatus />
      </I18nextProvider>,
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Ansicht wird berechnet …");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(status.textContent).toBe("Ansicht wird berechnet …");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(status.textContent).toBe("Ansicht wird berechnet … 2 s");
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(status.textContent).toBe("Ansicht wird berechnet … 12 s");
    const seconds = status.querySelector("[aria-hidden='true']");
    expect(seconds?.textContent).toBe(" 12 s");
  });

  test("in English", () => {
    vi.useFakeTimers();
    render(
      <I18nextProvider i18n={createI18n("en")}>
        <ComputingStatus />
      </I18nextProvider>,
    );
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByRole("status").textContent).toBe("Computing the view … 3 s");
  });
});

describe("the landscape while its first view is computed", () => {
  test("the filter bar is there above the status; a filter gives the running view up and asks for the narrower one", async () => {
    // A worker that never answers: every view stays "being computed".
    const calls: {
      readonly filters: unknown;
      readonly collapsed: unknown;
      readonly signal: AbortSignal | undefined;
    }[] = [];
    vi.spyOn(viewWorker(), "derive").mockImplementation((_source, request, _options, signal) => {
      calls.push({
        filters: request.filters,
        collapsed: request.type === "landscape" ? request.collapsed : undefined,
        signal,
      });
      return new Promise<ViewGraph>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    });
    const { router } = await renderApp({ workspace: await workspace() });
    const panel = await shown(() => screen.queryByRole("region", { name: "Landschaftsdiagramm" }));
    expect(computing(panel)).not.toBeNull();
    // No canvas yet, but the filters of the diagram panel's header row.
    expect(panel.querySelector(".react-flow")).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Filter" }));
    const site = screen.getByLabelText("Werk") as HTMLSelectElement;
    expect([...site.options].map((option) => option.textContent)).toEqual([
      "Alle Werke",
      "Werk A",
      "Werk B",
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(false);

    fireEvent.change(site, { target: { value: "org:werk_b" } });
    await shown(() => (calls.length === 2 ? calls : null));
    expect(router.state.location.search).toMatchObject({ site: "org:werk_b" });
    expect(calls[1]?.filters).toEqual({ sites: ["org:werk_b"] });
    // Nobody waits for the unfiltered view any more: its computation is given up.
    await shown(() => (calls[0]?.signal?.aborted === true ? calls : null));
    expect(calls[1]?.signal?.aborted).toBe(false);
    // Still computing, the filter still in reach, now with "Filter zurücksetzen".
    const narrowed = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    expect(computing(narrowed)).not.toBeNull();
    expect(screen.getByRole("button", { name: "Filter zurücksetzen" })).toBeTruthy();

    // The global choices need no completed graph: narrowing an expanded view can cancel it.
    fireEvent.click(within(narrowed).getByRole("button", { name: "Alle zuklappen" }));
    await shown(() => (calls.length === 3 ? calls : null));
    expect(router.state.location.search).toMatchObject({ site: "org:werk_b", collapsed: "all" });
    expect(calls[2]?.collapsed).toBe("all");
    expect(calls[2]?.filters).toEqual({ sites: ["org:werk_b"] });
    expect(calls[1]?.signal?.aborted).toBe(true);

    fireEvent.click(within(narrowed).getByRole("button", { name: "Alle aufklappen" }));
    await shown(() => (calls.length === 4 ? calls : null));
    expect(router.state.location.search).toMatchObject({ site: "org:werk_b", collapsed: "none" });
    expect(calls[3]?.collapsed).toEqual([]);
    expect(calls[2]?.signal?.aborted).toBe(true);
    expect(calls[3]?.signal?.aborted).toBe(false);
  });

  test.each(["pending", "failed"] as const)(
    "an open filter survives the first completed graph from %s",
    async (initial) => {
      const real = viewWorker().derive.bind(viewWorker());
      let release: (() => void) | undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const derive = vi
        .spyOn(viewWorker(), "derive")
        .mockImplementation(async (source, request, options, signal) => {
          await gate;
          return real(source, request, options, signal);
        });
      if (initial === "failed") derive.mockRejectedValueOnce(new Error("layout failed"));
      const { queryClient, router } = await renderApp({
        workspace: await workspace(),
        url: "/r/main/landscape?grouping=site",
      });
      const panel = await shown(() =>
        screen.queryByRole("region", { name: "Landschaftsdiagramm" }),
      );
      if (initial === "failed") {
        await shown(() =>
          within(panel).queryByText(
            "Die Ansicht konnte nicht geladen werden. Laden Sie die Seite neu.",
          ),
        );
      }
      expect(panel.querySelector(".react-flow")).toBeNull();
      const trigger = within(panel).getByRole("button", { name: "Filter" });
      fireEvent.click(trigger);
      const popover = screen.getByRole("dialog", { name: "Filter" });
      const origin = within(popover).getByRole("combobox", { name: "Herkunft" });
      origin.focus();
      expect(document.activeElement).toBe(origin);
      if (initial === "failed") {
        // Retry through the existing filter control, keeping its open popover and focus.
        fireEvent.change(origin, { target: { value: "local" } });
        await shown(() => (derive.mock.calls.length === 2 ? derive.mock.calls : null));
      }
      act(() => release?.());
      await viewsSettled(queryClient);
      await shown(() =>
        screen.getByRole("region", { name: "Landschaftsdiagramm" }).querySelector(".react-flow"),
      );
      // Same DOM, not a newly opened replacement: native selection and focus remain usable.
      expect(panel.isConnected).toBe(true);
      expect(popover.isConnected).toBe(true);
      expect(screen.getByRole("dialog", { name: "Filter" })).toBe(popover);
      expect(within(popover).getByRole("combobox", { name: "Herkunft" })).toBe(origin);
      expect(document.activeElement).toBe(origin);
      fireEvent.change(origin, { target: { value: "local" } });
      await shown(() => (router.state.location.search.origin === "local" ? origin : null));
      await viewsSettled(queryClient);
      expect(popover.isConnected).toBe(true);
      expect(document.activeElement).toBe(origin);
      expect(within(panel).getByRole("button", { name: "Filter · 1" })).toBe(trigger);
    },
  );

  test.each(["filter", "collapse"] as const)(
    "a failed view keeps controls and recovers after changing its %s",
    async (change) => {
      const real = viewWorker().derive.bind(viewWorker());
      const derive = vi.spyOn(viewWorker(), "derive").mockImplementation(real);
      derive.mockRejectedValueOnce(new Error("layout failed"));
      const { router, queryClient } = await renderApp({
        workspace: await workspace(),
        url: "/r/main/landscape?grouping=site&department=org%3Avertrieb&collapsed=none",
      });
      const message = "Die Ansicht konnte nicht geladen werden. Laden Sie die Seite neu.";
      await shown(() => screen.queryByText(message));
      const panel = screen.getByRole("region", { name: "Landschaftsdiagramm" });
      expect(within(panel).getByText(message)).toBeTruthy();
      expect(computing(panel)).toBeNull();
      expect(panel.querySelector(".react-flow")).toBeNull();
      expect(
        (within(panel).getByRole("button", { name: "Alle aufklappen" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
      expect(
        (within(panel).getByRole("button", { name: "Alle zuklappen" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
      expect(derive).toHaveBeenCalledTimes(1);

      if (change === "filter") {
        fireEvent.click(within(panel).getByRole("button", { name: "Filter · 1" }));
        fireEvent.change(screen.getByLabelText("Werk"), { target: { value: "org:werk_b" } });
      } else {
        fireEvent.click(within(panel).getByRole("button", { name: "Alle zuklappen" }));
      }
      await viewsSettled(queryClient);
      await shown(() =>
        screen.getByRole("region", { name: "Landschaftsdiagramm" }).querySelector(".react-flow"),
      );
      expect(screen.queryByText(message)).toBeNull();
      expect(derive).toHaveBeenCalledTimes(2);
      const recovered = derive.mock.calls[1]?.[1];
      expect(recovered).toMatchObject({
        type: "landscape",
        level: "L0",
        grouping: "site",
        ref: "main",
        collapsed: change === "collapse" ? "all" : [],
        filters: {
          departments: ["org:vertrieb"],
          ...(change === "filter" ? { sites: ["org:werk_b"] } : {}),
        },
      });
      expect(router.state.location.search).toMatchObject({
        grouping: "site",
        department: "org:vertrieb",
        collapsed: change === "collapse" ? "all" : "none",
        ...(change === "filter" ? { site: "org:werk_b" } : {}),
      });
    },
  );

  test.each([
    [
      "ref_not_found",
      "Für diesen Stand gibt es noch kein Modell. Ein Experte kann die Architekturdateien hochladen.",
    ],
    ["internal_error", "Die Ansicht konnte nicht geladen werden. Laden Sie die Seite neu."],
  ] as const)("a compiled-model failure %s has no recovery controls", async (error, message) => {
    const derive = vi.spyOn(viewWorker(), "derive");
    await renderApp({ workspace: error });
    await shown(() => screen.queryByText(message));
    expect(screen.queryByRole("region", { name: "Landschaftsdiagramm" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Filter/ })).toBeNull();
    expect(derive).not.toHaveBeenCalled();
  });
});

describe("the landscape while the next view is computed", () => {
  test("the view before stays, and the header row of its panel says that the next one is computed", async () => {
    const real = viewWorker().derive.bind(viewWorker());
    let hold = false;
    const held: {
      readonly release: () => void;
      readonly signal: AbortSignal | undefined;
    }[] = [];
    vi.spyOn(viewWorker(), "derive").mockImplementation(
      async (source, request, options, signal) => {
        // The first view at once; later ones wait, or reject when nobody needs them any more.
        if (hold) {
          await new Promise<void>((resolve, reject) => {
            held.push({ release: resolve, signal });
            signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
        }
        return real(source, request, options, signal);
      },
    );
    const { queryClient, router } = await renderApp({ workspace: await workspace() });
    await viewsSettled(queryClient);
    const panel = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    expect(panel.querySelector(".react-flow")).not.toBeNull();
    expect(computing(panel)).toBeNull();

    hold = true;
    fireEvent.click(within(panel).getByRole("button", { name: "Filter" }));
    fireEvent.change(screen.getByLabelText("Werk"), { target: { value: "org:werk_b" } });
    await shown(() => (held.length === 1 ? held : null));
    const waiting = screen.getByRole("region", { name: "Landschaftsdiagramm" });
    const status = await shown(() => computing(waiting));
    expect(status.textContent).toBe("Ansicht wird berechnet …");
    // The diagram of the unfiltered view is still drawn, and the filter can be changed again.
    expect(waiting.querySelector(".react-flow")).not.toBeNull();
    expect((screen.getByLabelText("Werk") as HTMLSelectElement).value).toBe("org:werk_b");

    // The old graph's collapsed counts must not disable a choice for the new request.
    const collapse = within(waiting).getByRole("button", { name: "Alle zuklappen" });
    expect((collapse as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(collapse);
    await shown(() => (held.length === 2 ? held : null));
    expect(router.state.location.search).toMatchObject({ site: "org:werk_b", collapsed: "all" });
    expect(held[0]?.signal?.aborted).toBe(true);

    const expand = within(waiting).getByRole("button", { name: "Alle aufklappen" });
    expect((expand as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(expand);
    await shown(() => (held.length === 3 ? held : null));
    expect(router.state.location.search).toMatchObject({ site: "org:werk_b", collapsed: "none" });
    expect(held[1]?.signal?.aborted).toBe(true);
    expect(held[2]?.signal?.aborted).toBe(false);
    expect(waiting.querySelector(".react-flow")).not.toBeNull();

    for (const job of held) job.release();
    await viewsSettled(queryClient);
    await shown(() =>
      computing(screen.getByRole("region", { name: "Landschaftsdiagramm" })) === null ? true : null,
    );
  });
});
