/** What the specs about documents (ADR-0049) create: a commit with their texts, and a picture. */
import { crc32, deflateSync } from "node:zlib";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect } from "./test";

/** A grey PNG of the given size, another one for each run. */
export function drawing(id: string, width: number, height: number): Buffer {
  const chunk = (type: string, content: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), content]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(content.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0], 8);
  const seed = crc32(Buffer.from(`${id} ${Date.now()}`));
  const rows = Buffer.alloc(height * (1 + width), 0xd0);
  for (let y = 0; y < height; y++) {
    rows[y * (1 + width)] = 0;
    for (let x = 0; x < 32; x++) rows[y * (1 + width) + 1 + x] = (seed >>> x) & 1 ? 0x40 : 0xb0;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** One commit on a branch with the session of `request`, as the editor sends it. */
export async function commit(
  request: APIRequestContext,
  ref: string,
  changes: { upsert?: object[]; delete?: string[] },
  more: object = {},
) {
  const refs = (await (await request.get("/api/v1/refs")).json()) as {
    refs: { name: string; commit: string }[];
  };
  const answer = await request.post(`/api/v1/refs/${encodeURIComponent(ref)}/commits`, {
    data: {
      expectedParent: refs.refs.find(({ name }) => name === ref)?.commit,
      origin: "editor",
      changes,
      ...more,
    },
  });
  expect(answer.status(), await answer.text()).toBe(201);
}

/** Opens an instruction of the demo company on `main` and waits for its picture, which the load brought. */
export async function expectDemoPicture(page: Page) {
  await page.goto(
    `/r/main/e/documents/${encodeURIComponent("document:einkauf.bestellung_anlegen")}`,
  );
  const picture = page.getByRole("img", { name: /^Maske „Bestellung anlegen“/ });
  await expect
    .poll(() => picture.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(1290);
}
