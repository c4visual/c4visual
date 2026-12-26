// The pictures of documents (ADR-0049 §6, #557) in the running app: an uploaded picture shows on
// Administration · Bilder under the app's Content-Security-Policy; deleted for good it is gone for the
// browser that just showed it, its content is refused until the admin allows it again, and then it is
// back in the same browser. An Expert's download of the documents of a version. The pictures are drawn
// anew for each run and removed at the end, so later specs see none.
import { crc32, deflateSync } from "node:zlib";
import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId } from "../support/writes";

const id = runId();
const WIDTH = 240;
const HEIGHT = 150;

/** A PNG no run before has uploaded: stripes in colours taken from the run id. */
function drawing(): Buffer {
  const chunk = (type: string, content: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), content]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(content.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header.set([8, 2], 8);
  const seed = crc32(Buffer.from(`${id} ${Date.now()}`));
  const rows = Buffer.alloc(HEIGHT * (1 + WIDTH * 3));
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH * 3; x++)
      rows[y * (1 + WIDTH * 3) + 1 + x] = (seed >>> ((x + (y >> 4)) % 24)) & 0xff;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from("Author\0Geheimperson", "latin1")),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const upload = (request: APIRequestContext, picture: Buffer) =>
  request.post("/api/v1/pictures", { data: { data: picture.toString("base64") } });

test("an admin sees a picture, deletes it for good and allows it again", async ({ page }) => {
  const admin = page.request;
  const picture = drawing();
  const stored = await upload(admin, picture);
  expect(stored.status(), await stored.text()).toBe(201);
  const { hash, bytes } = (await stored.json()) as { hash: string; bytes: number };
  // Without the author the file names.
  expect(bytes).toBeLessThan(picture.length);
  const url = `/api/v1/pictures/${hash}`;
  const short = hash.slice(0, 12);
  const row = page.locator(`[data-picture="${hash}"]`);
  /** What the browser itself gets, its cache included. */
  const statusInBrowser = () => page.evaluate(async (path) => (await fetch(path)).status, url);
  try {
    await page.goto("/admin/pictures?list=all");
    await expect(
      page.getByRole("heading", { level: 1, name: t("admin.pictures.title") }),
    ).toBeVisible();
    const image = row.getByRole("img", { name: t("admin.pictures.open", { hash: short }) });
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBe(WIDTH);

    await row
      .getByRole("button", { name: t("admin.pictures.forGood.named", { hash: short }) })
      .click();
    const dialog = page.getByRole("dialog", { name: t("admin.pictures.forGood.title") });
    await dialog
      .getByRole("button", { name: t("admin.pictures.forGood.confirm"), exact: true })
      .click();
    const status = page.getByText(t("admin.pictures.forGood.done", { hash: short }));
    await expect(status).toBeVisible();
    await expect(status).toBeFocused();
    await expect(row).toHaveCount(0);
    expect(await statusInBrowser()).toBe(410);
    expect((await upload(admin, picture)).status()).toBe(409);

    await page.getByRole("button", { name: t("admin.pictures.list.removed"), exact: true }).click();
    await row
      .getByRole("button", { name: t("admin.pictures.allowNamed", { hash: short }) })
      .click();
    const allowed = page.getByText(t("admin.pictures.allowed", { hash: short }));
    await expect(allowed).toBeVisible();
    await expect(allowed).toBeFocused();
    expect(await statusInBrowser()).toBe(410);
    expect((await upload(admin, picture)).status()).toBe(201);
    expect(await statusInBrowser()).toBe(200);
  } finally {
    await admin.post("/api/v1/admin/pictures/remove", {
      data: { hashes: [hash], mode: "for-good" },
    });
  }
});

test("an Expert downloads the documents of a version as one archive", async ({ page }) => {
  await page.goto("/r/main/e");
  await page.getByRole("button", { name: t("export.catalog"), exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: t("export.documents"), exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("c4visual-documents-main.zip");
  expect(await download.failure()).toBeNull();
  const chunks: Buffer[] = [];
  for await (const part of await download.createReadStream()) chunks.push(part as Buffer);
  const zip = Buffer.concat(chunks);
  expect(zip.subarray(0, 4).toString("latin1")).toBe("PK\x03\x04");
  // The example's system guide.
  expect(zip.includes("catalog/anleitungen/edi-stoerungen.md")).toBe(true);
});
