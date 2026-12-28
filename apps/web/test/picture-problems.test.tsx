// Why a picture is not taken (#568): each refusal of the store has a text that says what to do, and a refused picture
// keeps its dialog, the description somebody wrote and the pictures that wait behind it.
import {
  INVALID_PICTURE_REASONS,
  type InvalidPictureDetails,
  type PictureStoreFullDetails,
  type PictureTooLargeDetails,
  ROUTES,
} from "@c4visual/api-contract";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { pictureProblem } from "../src/features/document-editor/picture-dialog";
import { createI18n } from "../src/i18n";
import { ApiRequestError } from "../src/lib/api";
import { apiErrorResponse, json } from "./helpers";
import { holds, shown } from "./settle";
import { clipboard, openEditor, pictureFile } from "./visual-editor-fixtures";
import { withoutLayout } from "./write-document-fixtures";

const MIB = 1024 * 1024;
const BROKEN =
  "Die Datei lässt sich nicht lesen. Speichern Sie das Bild neu, zum Beispiel als PNG.";
const DIMENSIONS =
  "Das Bild ist zu groß. Verkleinern Sie es oder schneiden Sie den Ausschnitt zu, um den es geht.";
const FAILED = "Das Bild konnte nicht gespeichert werden. Versuchen Sie es noch einmal.";
const NO_PICTURE = "Das ist kein PNG, JPEG oder WebP. Andere Dateien lassen sich nicht einfügen.";

describe("the text of a refusal", () => {
  const { t } = createI18n("de");
  type Code = ConstructorParameters<typeof ApiRequestError>[0];
  const textOf = (code: Code, details?: unknown) =>
    pictureProblem(new ApiRequestError(code, 400, "x", details), t);

  // A reason the server gets one day has no row here until somebody writes its text.
  const OF_REASON: Record<InvalidPictureDetails["reason"], string> = {
    type: NO_PICTURE,
    broken: BROKEN,
    animated: "Bewegte Bilder werden nicht übernommen. Nehmen Sie ein einzelnes Bild.",
    dimensions: DIMENSIONS,
  };
  test.each(INVALID_PICTURE_REASONS)("no picture the store takes: %s", (reason) => {
    const details: InvalidPictureDetails = { reason };
    expect(textOf("invalid_picture", details)).toBe(OF_REASON[reason]);
  });

  const limit: PictureTooLargeDetails = { maxBytes: 10 * MIB };
  const full: PictureStoreFullDetails = { maxTotalBytes: 1024 * MIB };
  test.each<[string, Code, unknown, string]>([
    ["a reason nobody knows", "invalid_picture", { reason: "new" }, NO_PICTURE],
    ["too large", "payload_too_large", limit, "Das Bild ist zu groß. Erlaubt sind 10 MB."],
    // From a proxy in between, which names no limit.
    ["too large, without a limit", "payload_too_large", undefined, DIMENSIONS],
    [
      "removed for good",
      "picture_refused",
      undefined,
      "Dieses Bild hat die Administration endgültig entfernt. Es wird nicht wieder angenommen.",
    ],
    [
      "the store is full",
      "picture_store_full",
      full,
      "Der Speicher für Bilder ist voll. Wenden Sie sich an Ihre Administration.",
    ],
    ["any other code", "internal_error", undefined, FAILED],
  ])("%s", (_name, code, details, text) => {
    expect(textOf(code, details)).toBe(text);
  });

  test("what is no answer of the server", () => {
    expect(pictureProblem(new TypeError("x"), t)).toBe(FAILED);
  });
});

describe("the dialog", () => {
  let restore: () => void;
  beforeAll(() => {
    restore = withoutLayout();
  });
  afterAll(() => restore());

  const HASH = "ab".repeat(32);
  const dialog = () => within(screen.getByRole("dialog", { name: "Bild einfügen" }));
  const insert = () => dialog().getByRole<HTMLButtonElement>("button", { name: "Einfügen" });
  const description = () => dialog().getByRole<HTMLInputElement>("textbox");

  test("a refused picture keeps its dialog, its description and the pictures behind it", async () => {
    let refused = true;
    const uploads: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(url).toBe(ROUTES.uploadPicture.path);
      uploads.push(atob((JSON.parse(String(init.body)) as { data: string }).data));
      return refused
        ? apiErrorResponse(422, "invalid_picture", { reason: "broken" })
        : json(201, { hash: HASH, type: "image/png", width: 1, height: 1, bytes: 1 });
    });
    const { user, editor, cursorBehind, text } = openEditor("eins\n");
    cursorBehind("eins");
    fireEvent.paste(editor(), clipboard({}, [pictureFile("a.png"), pictureFile("b.png")]));
    expect(dialog().getByText("Danach folgt noch 1 Bild.")).toBeDefined();
    await user.click(description());
    await user.paste("Die Maske");
    await holds(() => !insert().disabled);
    await user.click(insert());
    const alert = await shown(() => dialog().queryByRole("alert"));
    expect(alert.textContent).toBe(BROKEN);
    expect(description().value).toBe("Die Maske");
    expect(dialog().getByText("Danach folgt noch 1 Bild.")).toBeDefined();
    expect(text()).toBe("eins\n");
    // The same picture again, once the reason is gone; then it is the next one's turn.
    refused = false;
    await user.click(insert());
    await shown(() => (dialog().queryByText("Danach folgt noch 1 Bild.") === null ? true : null));
    expect(text()).toBe(`eins\n\n![Die Maske](picture:${HASH})\n`);
    expect(uploads).toEqual(["a.png", "a.png"]);
    expect(description().value).toBe("");
    expect(dialog().queryByRole("alert")).toBeNull();
    await user.click(dialog().getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(uploads).toHaveLength(2);
  });

  test("a film that is dropped or pasted is not even read", async () => {
    const read = vi.spyOn(FileReader.prototype, "readAsDataURL");
    const { editor } = openEditor("eins\n");
    const film = new File(["x"], "a.mp4", { type: "video/mp4" });
    fireEvent.paste(editor(), clipboard({}, [film]));
    expect(dialog().getByRole("alert").textContent).toBe(NO_PICTURE);
    expect(insert().disabled).toBe(true);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  test("a file this computer cannot read is said, and never sent", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    const read = vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (
      this: FileReader,
    ) {
      this.dispatchEvent(new ProgressEvent("error"));
    });
    try {
      const { editor } = openEditor("eins\n");
      fireEvent.paste(editor(), clipboard({}, [pictureFile("a.png")]));
      expect((await shown(() => dialog().queryByRole("alert"))).textContent).toBe(BROKEN);
      expect(insert().disabled).toBe(true);
      expect(fetched).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });
});
