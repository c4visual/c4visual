// Administration · Bilder (ADR-0049 §6): how full the store is, the three lists, deleting for good, tidying
// up, allowing again; and the download of a version's documents in the export menu.
import type { AdminPicture, PicturesResponse } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { pictureSize } from "../src/features/admin/pictures";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const URL = "/api/v1/admin/pictures";
const MB = 1024 * 1024;
const hashOf = (digit: string) => digit.repeat(64);

function picture(digit: string, overrides: Partial<AdminPicture> = {}): AdminPicture {
  return {
    hash: hashOf(digit),
    type: "image/png",
    width: 800,
    height: 600,
    bytes: 340_000,
    uploadedAt: "2026-11-01T08:00:00.000Z",
    uploadedBy: "Anna Weber",
    uses: [],
    useCount: 0,
    removed: null,
    ...overrides,
  };
}

const LISTS: Record<string, AdminPicture[]> = {
  unused: [picture("a"), picture("b", { uploadedBy: null })],
  all: [
    picture("c", { uses: ["departments/einkauf/bestellen.md"], useCount: 7, type: "image/jpeg" }),
    picture("a"),
    picture("b"),
  ],
  removed: [
    picture("d", { removed: { at: "2026-12-01T08:00:00.000Z", refused: true } }),
    picture("e", { removed: { at: "2026-12-02T08:00:00.000Z", refused: false } }),
  ],
};

async function open(
  options: {
    url?: string;
    total?: number;
    fail?: boolean;
    /** The list's answer waits for it. */
    wait?: () => Promise<void>;
    /** Everything asked for was changed by somebody else. */
    kept?: boolean;
  } = {},
) {
  const gone = new Set<string>();
  const requests: ApiRequest[] = [];
  const rendered = await renderApp({
    url: options.url ?? "/admin/pictures",
    session: session({ role: "admin" }),
    routes: async (request) => {
      if (!request.url.startsWith(URL)) return undefined;
      requests.push(request);
      if (request.method === "GET") {
        const query = new URLSearchParams(request.url.split("?")[1]);
        await options.wait?.();
        const pictures = (LISTS[query.get("list") ?? ""] ?? []).filter(
          ({ hash }) => !gone.has(hash),
        );
        const answer: PicturesResponse = {
          pictures,
          total: options.total ?? pictures.length,
          page: Number(query.get("page")),
          store: {
            count: 3,
            bytes: 84 * MB,
            maxTotalBytes: 2000 * MB,
            maxPictureBytes: 10 * MB,
            unused: { count: 2, bytes: 680_000 },
          },
        };
        return json(200, answer);
      }
      if (options.fail) return apiErrorResponse(500, "internal_error");
      if (request.url === `${URL}/remove`) {
        const { hashes } = request.body as { hashes: string[] };
        if (options.kept) return json(200, { removed: [], kept: hashes });
        gone.add(hashes[0] ?? "");
        // Of the unused ones the second is used again.
        return json(200, { removed: hashes.slice(0, 1), kept: hashes.slice(1) });
      }
      return new Response(null, { status: 204 });
    },
  });
  await screen.findByText("Belegter Speicher");
  await queriesSettled(rendered.queryClient);
  return { ...rendered, requests, writes: () => requests.filter(({ method }) => method !== "GET") };
}

const row = (digit: string) => {
  const found = document.querySelector<HTMLElement>(`[data-picture="${hashOf(digit)}"]`);
  if (found === null) throw new Error(`no row ${digit}`);
  return found;
};

describe("Administration · Bilder", () => {
  test("opens with the unused pictures and says how full the store is", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 1, name: "Bilder" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Bilder" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("84 MB")).toBeTruthy();
    expect(screen.getByText("von 2.000 MB")).toBeTruthy();
    expect(screen.getByText("je höchstens 10 MB")).toBeTruthy();
    const first = within(row("a"));
    const image = first.getByRole("img", { name: "Bild aaaaaaaaaaaa, öffnet in einem neuen Tab" });
    expect(image.getAttribute("src")).toBe(`/api/v1/pictures/${hashOf("a")}`);
    expect(first.getByText("PNG · 800 × 600 · 332 KB")).toBeTruthy();
    expect(first.getByText(/^Zuletzt hochgeladen .*, zuerst von Anna Weber\.$/)).toBeTruthy();
    expect(first.getByText("Kein Dokument nennt es heute.")).toBeTruthy();
    expect(within(row("b")).getByText(/^Zuletzt hochgeladen [^,]+, [^,]+\.$/)).toBeTruthy();
  });

  test("deletes a used picture for good after asking, and names where it is used", async () => {
    const user = userEvent.setup();
    const { writes, router } = await open({ url: "/admin/pictures?list=all" });
    expect(within(row("c")).getByText("und 6 weitere Dateien")).toBeTruthy();
    await user.click(
      within(row("c")).getByRole("button", { name: "Bild cccccccccccc endgültig löschen" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Dieses Bild endgültig löschen?" });
    expect(within(dialog).getByText("7 Dateien nennen es heute:")).toBeTruthy();
    expect(within(dialog).getByText("departments/einkauf/bestellen.md")).toBeTruthy();
    expect(within(dialog).getByText(/Ältere Sicherungen enthalten das Bild/)).toBeTruthy();
    expect(writes()).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(writes()).toEqual([]);

    await user.click(
      within(row("c")).getByRole("button", { name: "Bild cccccccccccc endgültig löschen" }),
    );
    await user.click(await screen.findByRole("button", { name: "Endgültig löschen" }));
    const status = await screen.findByText("Das Bild cccccccccccc wurde endgültig gelöscht.");
    // Its row and button are gone: the status line has the focus, not nothing.
    expect(document.querySelector(`[data-picture="${hashOf("c")}"]`)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(status));
    expect(status.className).not.toContain("hidden");
    expect(writes().map(({ body }) => body)).toEqual([{ mode: "for-good", hashes: [hashOf("c")] }]);
    expect(router.state.location.href).toBe("/admin/pictures?list=all");
  });

  test("tidies up the unused pictures shown, and says what stayed", async () => {
    const user = userEvent.setup();
    const { writes } = await open();
    await user.click(screen.getByRole("button", { name: "Diese 2 ungenutzten Bilder löschen" }));
    const dialog = await screen.findByRole("dialog", { name: "2 ungenutzte Bilder löschen?" });
    expect(within(dialog).getByText(/^Das gibt 664 KB frei\./)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await screen.findByText(
      "1 ungenutztes Bild wurde gelöscht. 1 Bild blieb, wie es war: Es gilt nicht mehr als ungenutzt oder war schon gelöscht.",
    );
    expect(writes().map(({ body }) => body)).toEqual([
      { mode: "unused", hashes: [hashOf("a"), hashOf("b")] },
    ]);
  });

  test("a failure stays in the dialog", async () => {
    const user = userEvent.setup();
    await open({ fail: true });
    await user.click(screen.getByRole("button", { name: "Diese 2 ungenutzten Bilder löschen" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Löschen" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
  });

  test("the deleted ones: allows one again, refuses one that was tidied up; no preview", async () => {
    const user = userEvent.setup();
    const { writes, router } = await open();
    await user.click(screen.getByRole("button", { name: "Gelöscht" }));
    await screen.findByText("Hochladen gesperrt");
    expect(router.state.location.href).toBe("/admin/pictures?list=removed");
    expect(screen.queryByRole("img")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Bild dddddddddddd wieder erlauben" }));
    const status = await screen.findByText(/^Das Bild dddddddddddd darf wieder hochgeladen werden/);
    await waitFor(() => expect(document.activeElement).toBe(status));
    expect(writes().map(({ url }) => url)).toEqual([`${URL}/${hashOf("d")}/allow`]);
    expect(
      within(row("e")).getByRole("button", { name: "Hochladen des Bildes eeeeeeeeeeee sperren" }),
    ).toBeTruthy();
    // Its content is gone already, so the dialog asks for the refusal only.
    await user.click(
      within(row("e")).getByRole("button", { name: "Hochladen des Bildes eeeeeeeeeeee sperren" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Hochladen dieses Bildes sperren?" });
    expect(within(dialog).queryByText(/Sicherungen/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Hochladen sperren" }));
    await screen.findByText("Das Bild eeeeeeeeeeee kann nicht mehr hochgeladen werden.");
  });

  test("a picture somebody else deleted for good in the meantime is reported as deleted", async () => {
    const user = userEvent.setup();
    await open({ url: "/admin/pictures?list=all", kept: true });
    await user.click(
      within(row("c")).getByRole("button", { name: "Bild cccccccccccc endgültig löschen" }),
    );
    await user.click(await screen.findByRole("button", { name: "Endgültig löschen" }));
    await screen.findByText("Das Bild cccccccccccc wurde endgültig gelöscht.");
  });

  test("the dialog waits for the list, whatever is pressed, and then hands over the focus", async () => {
    const user = userEvent.setup();
    let release: (() => void) | undefined;
    let hold = false;
    await open({
      url: "/admin/pictures?list=all",
      wait: () =>
        hold
          ? new Promise((resolve) => {
              release = resolve;
            })
          : Promise.resolve(),
    });
    await user.click(
      within(row("c")).getByRole("button", { name: "Bild cccccccccccc endgültig löschen" }),
    );
    hold = true;
    await user.click(await screen.findByRole("button", { name: "Endgültig löschen" }));
    await waitFor(() => expect(release).toBeDefined());
    expect(screen.getByRole("button", { name: "Abbrechen" }).hasAttribute("disabled")).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();
    release?.();
    const status = await screen.findByText("Das Bild cccccccccccc wurde endgültig gelöscht.");
    await waitFor(() => expect(document.activeElement).toBe(status));
  });

  test("another list never stands under the new list's title", async () => {
    const user = userEvent.setup();
    let release: (() => void) | undefined;
    let hold = false;
    await open({
      url: "/admin/pictures?list=all",
      wait: () => (hold ? new Promise((resolve) => (release = resolve)) : Promise.resolve()),
    });
    hold = true;
    await user.click(screen.getByRole("button", { name: "Ungenutzt" }));
    await screen.findByText("Bilder werden geladen …");
    expect(document.querySelector("[data-picture]")).toBeNull();
    expect(screen.queryByRole("button", { name: /ungenutzte.* löschen/ })).toBeNull();
    release?.();
    await screen.findByRole("button", { name: "Diese 2 ungenutzten Bilder löschen" });
  });

  test("those of knowledge sources: their own list, names, preview and address", async () => {
    const user = userEvent.setup();
    const { requests, writes, router } = await open({ url: "/admin/pictures?list=all" });
    await user.click(screen.getByRole("button", { name: "Wissensquellen" }));
    await screen.findByText(/^Alle gespeicherten Bilder von Wissensquellen/);
    expect(router.state.location.href).toBe("/admin/pictures?list=all&purpose=knowledge");
    expect(requests.at(-1)?.url).toBe(`${URL}?list=all&page=1&purpose=knowledge`);
    const image = within(row("c")).getByRole("img");
    expect(image.getAttribute("src")).toBe(`${URL}/${hashOf("c")}`);
    expect(within(row("a")).getByText("Keine Wissensquelle zeigt es heute.")).toBeTruthy();
    await user.click(
      within(row("c")).getByRole("button", { name: "Bild cccccccccccc endgültig löschen" }),
    );
    expect(await screen.findByText("7 Wissensquellen zeigen es heute:")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Endgültig löschen" }));
    await screen.findByText("Das Bild cccccccccccc wurde endgültig gelöscht.");
    expect(writes().map(({ body }) => body)).toEqual([
      { mode: "for-good", hashes: [hashOf("c")], purpose: "knowledge" },
    ]);
    await user.click(screen.getByRole("button", { name: "Gelöscht" }));
    await user.click(
      await screen.findByRole("button", { name: "Bild dddddddddddd wieder erlauben" }),
    );
    await screen.findByText(/^Das Bild dddddddddddd darf wieder/);
    expect(writes().at(-1)?.url).toBe(`${URL}/${hashOf("d")}/allow?purpose=knowledge`);
    await user.click(screen.getByRole("button", { name: "Dokumente" }));
    await waitFor(() => expect(router.state.location.href).toBe("/admin/pictures?list=removed"));
  });

  test("more than one page: the page is in the address", async () => {
    const user = userEvent.setup();
    const { requests, router } = await open({ total: 120 });
    expect(screen.getByText("Seite 1 von 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByText("Seite 2 von 3");
    expect(router.state.location.href).toBe("/admin/pictures?page=2");
    expect(requests.at(-1)?.url).toBe(`${URL}?list=unused&page=2`);
    await user.click(screen.getByRole("button", { name: "Zurück" }));
    await screen.findByText("Seite 1 von 3");
    expect(router.state.location.href).toBe("/admin/pictures");
  });

  test("an Expert sees the note and asks for nothing", async () => {
    const asked: string[] = [];
    await renderApp({
      url: "/admin/pictures",
      session: session({ role: "expert" }),
      routes: ({ url }) => {
        if (url.startsWith(URL)) asked.push(url);
        return undefined;
      },
    });
    expect(await screen.findByText(/Nur für Administratoren/)).toBeTruthy();
    expect(asked).toEqual([]);
  });
});

test("pictureSize: KB below one megabyte, never 0 for something", () => {
  expect(pictureSize("de", 0)).toBe("0 KB");
  expect(pictureSize("de", 12)).toBe("1 KB");
  expect(pictureSize("de", 3.44 * MB)).toBe("3,4 MB");
  expect(pictureSize("en", 1999.6 * MB)).toBe("2,000 MB");
});
