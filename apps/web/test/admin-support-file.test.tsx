import type { SupportFileResponse } from "@c4visual/api-contract";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { apiErrorResponse, json, renderApp, session } from "./helpers";

// Administration → „Support-Datei“ (ADR-0056): all of the file is shown before it is downloaded, and it is the very same.

const URL_ = "/api/v1/admin/support-file";
const file = (text: string): SupportFileResponse => ({
  name: "c4visual-support-2027-01-12.txt",
  text,
});
const FIRST = file("C4visual support file (format 1)\n\nSERVER\n  version   0.6.7\n");

async function open(
  options: {
    readonly answers?: (() => Response | Promise<Response>)[];
    readonly locale?: "de" | "en";
    readonly role?: "admin" | "expert";
  } = {},
) {
  const asked: string[] = [];
  const answers = options.answers ?? [() => json(200, FIRST)];
  const app = await renderApp({
    url: "/admin/support-file",
    session: session({ role: options.role ?? "admin" }),
    locale: options.locale ?? "de",
    routes: ({ url, method }) => {
      if (url !== URL_) return undefined;
      asked.push(method);
      return (answers.length > 1 ? answers.shift() : answers[0])?.();
    },
  });
  return { ...app, asked };
}
const shown = () => screen.getByRole("region", { name: FIRST.name }).textContent;

describe("Administration · Support-Datei", () => {
  test("asks for nothing before the click, then shows, downloads and copies the same text", async () => {
    const { user, asked } = await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Support-Datei");
    const guide = screen.getByRole("link", { name: "Anleitung" });
    expect(guide.getAttribute("href")).toBe("/help/de/operate/running#support-datei");
    expect(screen.queryByRole("button", { name: "Herunterladen" })).toBeNull();
    expect(asked).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Datei zusammenstellen" }));
    expect((await screen.findByRole("region", { name: FIRST.name })).textContent).toBe(FIRST.text);
    expect(asked).toEqual(["POST"]);
    // Whoever uses the keyboard goes on at the text.
    expect(document.activeElement).toBe(screen.getByRole("region", { name: FIRST.name }));

    const blobs: Blob[] = [];
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: (blob: Blob) => `blob:${blobs.push(blob)}`,
        revokeObjectURL: () => {},
      }),
    );
    onTestFinished(() => {
      click.mockRestore();
      vi.unstubAllGlobals();
    });
    fireEvent.click(screen.getByRole("button", { name: "Herunterladen" }));
    expect(names).toEqual([FIRST.name]);
    expect(await blobs[0]?.text()).toBe(FIRST.text);
    await user.click(screen.getByRole("button", { name: /kopieren/i }));
    expect(await navigator.clipboard.readText()).toBe(FIRST.text);
    // Neither asks the server again.
    expect(asked).toEqual(["POST"]);
  });

  test("a new one takes the place of the last, which stays when the server does not answer", async () => {
    const second = file("second\n");
    const { user, asked } = await open({
      answers: [
        () => apiErrorResponse(503, "service_unavailable"),
        () => json(200, FIRST),
        () => apiErrorResponse(503, "service_unavailable"),
        () => json(200, second),
      ],
    });
    await user.click(screen.getByRole("button", { name: "Datei zusammenstellen" }));
    const failed = "Die Datei ließ sich nicht zusammenstellen. Bitte versuchen Sie es noch einmal.";
    expect((await screen.findByRole("alert")).textContent).toBe(failed);
    await user.click(screen.getByRole("button", { name: "Datei zusammenstellen" }));
    await waitFor(() => expect(shown()).toBe(FIRST.text));
    expect(screen.queryByRole("alert")).toBeNull();
    const again = screen.getByRole("button", { name: "Neu zusammenstellen" });
    await user.click(again);
    expect((await screen.findByRole("alert")).textContent).toBe(failed);
    expect(shown()).toBe(FIRST.text);
    await user.click(again);
    await waitFor(() => expect(shown()).toBe(second.text));
    // A new one is announced, and whoever clicked stays at the button.
    expect(screen.getByText("Die Datei ist zusammengestellt.").getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(again);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(asked).toHaveLength(4);
  });

  test("one click is one file, however long it takes", async () => {
    let answer = (_: Response) => {};
    const { user, asked } = await open({
      answers: [() => new Promise<Response>((resolve) => (answer = resolve))],
    });
    await user.click(screen.getByRole("button", { name: "Datei zusammenstellen" }));
    const waiting = await screen.findByRole("button", { name: "Wird zusammengestellt …" });
    // It keeps the focus, and a second click does nothing.
    expect(document.activeElement).toBe(waiting);
    await user.click(waiting);
    expect(screen.getByText("Wird zusammengestellt …", { selector: "[role=status]" })).toBeTruthy();
    expect(asked).toEqual(["POST"]);
    answer(json(200, FIRST));
    await waitFor(() => expect(shown()).toBe(FIRST.text));
  });

  test("whoever went on meanwhile stays where they are when the file comes", async () => {
    let answer = (_: Response) => {};
    const { user } = await open({
      answers: [() => new Promise<Response>((resolve) => (answer = resolve))],
    });
    await user.click(screen.getByRole("button", { name: "Datei zusammenstellen" }));
    const guide = screen.getByRole("link", { name: "Anleitung" });
    guide.focus();
    answer(json(200, FIRST));
    await waitFor(() => expect(shown()).toBe(FIRST.text));
    expect(document.activeElement).toBe(guide);
  });

  test.each([
    [
      "de",
      /^Die Datei sagt aber, welche Funktionen Sie nutzen, wie groß /,
      "Befehl auf dem Server",
      "de/operate/running#support-datei",
    ],
    [
      "en",
      /^The file does say which functions you use, how large /,
      "command on the server",
      "operate/running#support-file",
    ],
  ] as const)(
    "says what is not in it, what it tells all the same, and the way without a server (%s)",
    async (locale, tells, command, guide) => {
      await open({ locale });
      expect(screen.getByText(tells)).toBeTruthy();
      expect(
        within(screen.getByRole("main")).getAllByRole("listitem").length,
      ).toBeGreaterThanOrEqual(4);
      expect(screen.getByRole("link", { name: command }).getAttribute("href")).toBe(
        `/help/${guide}`,
      );
    },
  );

  test("anybody but an admin gets the note and no button", async () => {
    const { asked } = await open({ role: "expert" });
    expect(screen.getByText(/Nur für Administratoren/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Datei zusammenstellen" })).toBeNull();
    expect(asked).toEqual([]);
  });
});
