// Native export evidence runs only against the real compose image in CI. No screenshot or
// diagram fixtures replace the model, worker, bpmn-js, font loading, canvas or download code.
import { readFile, writeFile } from "node:fs/promises";
import { UpdateUserPreferencesRequest, type UserPreferences } from "@c4visual/api-contract";
import type { Page, TestInfo } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { signIn } from "./support/oidc";
import { expect, guardPage, releaseRoutes, test } from "./support/test";
import { tEn as t } from "./support/texts";

const CASES = [
  { name: "landscape", path: "landscape?grouping=department&collapsed=none", kind: "graph" },
  { name: "collapsed", path: "landscape?grouping=department&collapsed=all", kind: "graph" },
  { name: "capabilities", path: "capabilities", kind: "graph" },
  { name: "data", path: "masterdata/material", kind: "graph" },
  { name: "journey", path: "process/o2c", kind: "bpmn" },
  { name: "matrix", path: "masterdata/data-ownership", kind: "table" },
  { name: "interfaces", path: "e/interfaces", kind: "table" },
  { name: "process-matrix", path: "e/process-matrix", kind: "table" },
] as const;

async function download(
  page: Page,
  format: "svg" | "png" | "csv" | "xlsx",
  name: string,
  info: TestInfo,
) {
  await page.getByRole("button", { name: t("export.button"), exact: true }).click();
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: t(`export.${format}`), exact: true }).click(),
  ]);
  expect(saved.suggestedFilename()).toMatch(new RegExp(`-[0-9]{4}-[0-9]{2}-[0-9]{2}\\.${format}$`));
  const path = info.outputPath(`${name}.${format}`);
  await saved.saveAs(path);
  expect(await saved.failure()).toBeNull();
  await info.attach(`${name}.${format}`, { path });
  await expect(page.getByRole("button", { name: t("export.button"), exact: true })).toBeFocused();
  return readFile(path);
}

async function printEvidence(
  page: Page,
  stem: string,
  size: { width: number; height: number },
  info: TestInfo,
) {
  // Only replace the OS dialog entry point. The application's real iframe, parser, font load,
  // dimensions and @page CSS are retained. This is native print-pipeline evidence, not an OS
  // Save-as-PDF dialog or a PowerPoint/Inkscape compatibility claim.
  await page.getByRole("button", { name: t("export.button"), exact: true }).click();
  await page.getByRole("menuitem", { name: t("export.pdf"), exact: true }).click();
  const frame = page.locator("iframe[data-view-export-print]");
  await expect(frame).toHaveCount(1);
  await expect(frame.contentFrame().locator("html")).toHaveAttribute(
    "data-export-print-ready",
    "true",
  );
  const html = await frame.evaluate((element) => {
    if (!(element instanceof HTMLIFrameElement) || element.contentDocument === null)
      throw new Error("Missing print document");
    return element.contentDocument.documentElement.outerHTML;
  });
  const paper = {
    width: Math.ceil(size.width * 0.75) + 1,
    height: Math.ceil(size.height * 0.75) + 1,
  };
  expect(html).toContain(`size:${paper.width}pt ${paper.height}pt;margin:0`);
  const printed = await page.context().newPage();
  const check = await guardPage(printed);
  try {
    // Retain the server's origin/CSP, so the exact print HTML's existing font URLs resolve.
    await printed.goto("/help/use/read-the-architecture");
    await printed.setContent(html);
    await printed.evaluate(() => document.fonts.ready);
    await printed.setViewportSize({ width: Math.ceil(size.width), height: Math.ceil(size.height) });
    const imagePath = info.outputPath(`${stem}-print.png`);
    await printed.screenshot({ path: imagePath, fullPage: true, animations: "disabled" });
    await info.attach(`${stem}-print.png`, { path: imagePath, contentType: "image/png" });
    const pdfPath = info.outputPath(`${stem}.pdf`);
    const pdf = await printed.pdf({
      path: pdfPath,
      preferCSSPageSize: true,
      printBackground: true,
    });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect([...pdf.toString("latin1").matchAll(/\/Type\s*\/Page\b/gu)]).toHaveLength(1);
    const media = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/u.exec(
      pdf.toString("latin1"),
    );
    expect(media).not.toBeNull();
    expect(Number(media?.[1])).toBeCloseTo(paper.width, 0);
    expect(Number(media?.[2])).toBeCloseTo(paper.height, 0);
    expect(Number(media?.[1])).toBeGreaterThanOrEqual(size.width * 0.75);
    expect(Number(media?.[2])).toBeGreaterThanOrEqual(size.height * 0.75);
    await info.attach(`${stem}.pdf`, { path: pdfPath, contentType: "application/pdf" });
    check();
  } finally {
    await releaseRoutes(printed);
    await printed.close();
  }
}

test.describe("view exports", () => {
  test.use({ locale: "en" });
  test.beforeEach(async ({ page }) => {
    // Presentation preferences alone are isolated: parallel read-only specs share an account.
    // Real model/permissions/API data and all rendering/export code stay untouched.
    let preferences: UserPreferences = { audience: "management" };
    await page.route("**/api/v1/me/preferences", async (route) => {
      if (route.request().method() === "PUT")
        preferences = UpdateUserPreferencesRequest.parse(route.request().postDataJSON());
      else if (route.request().method() !== "GET") return route.continue();
      await route.fulfill({ json: preferences });
    });
    await page.addInitScript(() => {
      window.print = () => {
        document.documentElement.dataset.exportPrintReady = "true";
      };
    });
  });

  for (const theme of ["light", "dark"] as const) {
    for (const view of CASES) {
      test(`${view.name} ${theme} vector and 2x PNG`, async ({ page }, info) => {
        await page.goto(`/r/main/${view.path}`);
        const button = page.getByRole("button", { name: t("export.button"), exact: true });
        await expect(button).toBeEnabled();
        await button.click();
        // Default light is independent of the app's own theme; dark is an explicit export choice.
        await expect(
          page.getByRole("menuitemradio", { name: t("export.themeLight"), exact: true }),
        ).toHaveAttribute("data-state", "checked");
        if (theme === "dark")
          await page
            .getByRole("menuitemradio", { name: t("export.themeDark"), exact: true })
            .click();
        else await page.keyboard.press("Escape");
        const stem = `view-export-${view.name}-${theme}`;
        const svg = (await download(page, "svg", stem, info)).toString("utf8");
        const parsed = await page.evaluate((xml) => {
          const doc = new DOMParser().parseFromString(xml, "image/svg+xml");
          const root = doc.documentElement;
          return {
            width: Number(root.getAttribute("width")),
            height: Number(root.getAttribute("height")),
            nodes: [...doc.querySelectorAll("[data-node]")].map((node) =>
              node.getAttribute("data-node"),
            ),
            groups: [...doc.querySelectorAll("[data-group]")].map((node) =>
              node.getAttribute("data-group"),
            ),
            edges: doc.querySelectorAll("[data-edge]").length,
            badges: doc.querySelectorAll("[data-badge]").length,
            active: doc.querySelectorAll("parsererror,script,foreignObject,image,iframe").length,
            title: doc.querySelector("title")?.textContent,
            description: doc.querySelector("desc")?.textContent,
          };
        }, svg);
        expect(parsed.active).toBe(0);
        expect(parsed.width).toBeGreaterThan(0);
        expect(parsed.height).toBeGreaterThan(0);
        expect(parsed.description).toMatch(/main.*[0-9a-f]{40}.*[0-9]{4}-[0-9]{2}-[0-9]{2}/u);
        if (view.kind === "graph") {
          const shown = await page
            .locator(".react-flow__node")
            .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-id")));
          expect([...parsed.nodes, ...parsed.groups].sort()).toEqual(shown.sort());
          expect(parsed.edges).toBe(await page.locator(".react-flow__edge").count());
        } else if (view.kind === "bpmn") {
          expect(svg).toContain("Task_Angebot");
          expect(svg).toContain("bpmn.io");
          expect(parsed.badges).toBeGreaterThan(0);
        } else {
          expect(svg).toContain("ERP");
          expect(await page.getByRole("table").count()).toBeGreaterThan(0);
        }
        const png = await download(page, "png", stem, info);
        expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
        expect(size).toEqual({
          width: Math.ceil(parsed.width * 2),
          height: Math.ceil(parsed.height * 2),
        });
        // A real decode and alpha/content check detects blank canvas output, not just a PNG header.
        const pixels = await page.evaluate(
          async (bytes) => {
            const image = await createImageBitmap(
              new Blob([new Uint8Array(bytes)], { type: "image/png" }),
            );
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext("2d");
            if (ctx === null) throw new Error("Missing canvas");
            ctx.drawImage(image, 0, 0);
            const data = ctx.getImageData(0, 0, image.width, image.height).data;
            const first = data.slice(0, 4);
            let changed = 0,
              transparent = 0;
            for (let i = 0; i < data.length; i += 4) {
              if (data[i + 3] !== 255) transparent++;
              if (data[i] !== first[0] || data[i + 1] !== first[1] || data[i + 2] !== first[2])
                changed++;
            }
            image.close();
            return { changed, transparent };
          },
          [...png],
        );
        expect(pixels.transparent).toBe(0);
        expect(pixels.changed).toBeGreaterThan(100);
        if (view.kind === "table" && theme === "light") {
          const csv = await download(page, "csv", stem, info);
          expect(csv.toString("utf8")).toContain("ERP");
          expect(csv.subarray(0, 3)).toEqual(Buffer.from([239, 187, 191]));
          const xlsx = await download(page, "xlsx", stem, info);
          const worksheet = unzipSync(xlsx)["xl/worksheets/sheet1.xml"];
          expect(worksheet).toBeDefined();
          const xml = strFromU8(worksheet ?? new Uint8Array());
          expect(xml).toContain("ERP");
          expect(xml).toContain('t="inlineStr"');
          expect(xml).not.toMatch(/<f(?:[ >])/u);
        }
        if (view.name === "landscape" || view.name === "journey" || view.name === "matrix")
          await printEvidence(page, stem, parsed, info);
        if (view.name === "journey") {
          await button.click();
          await page
            .getByRole("menuitemradio", { name: t("explore.journey.path"), exact: true })
            .click();
          const pathSvg = (await download(page, "svg", `${stem}-path`, info)).toString("utf8");
          const ids = await page
            .locator(".react-flow__node")
            .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-id")));
          const exportedIds = await page.evaluate((xml) => {
            const doc = new DOMParser().parseFromString(xml, "image/svg+xml");
            return [...doc.querySelectorAll("[data-node],[data-group]")].map(
              (node) => node.getAttribute("data-node") ?? node.getAttribute("data-group"),
            );
          }, pathSvg);
          expect(exportedIds.sort()).toEqual(ids.sort());
          expect(pathSvg).toContain(t("explore.journey.path"));
          expect(pathSvg).not.toContain("bpmn.io");
          await download(page, "png", `${stem}-path`, info);
        }
        const receipt = info.outputPath(`${stem}.json`);
        await writeFile(
          receipt,
          JSON.stringify({ view: view.name, theme, parsed, png: size, pixels }, null, 2),
        );
        await info.attach(`${stem}.json`, { path: receipt, contentType: "application/json" });
        await expect(page.getByRole("alert").filter({ hasText: t("export.error") })).toHaveCount(0);
      });
    }
  }
});

test.describe("catalog reader exports", () => {
  test.use({ locale: "en", storageState: { cookies: [], origins: [] } });
  test("a viewer downloads the current catalog without opening import", async ({ page }, info) => {
    await signIn(page, "viewer", "/r/main/e");
    const button = page.getByRole("button", { name: t("export.catalog"), exact: true });
    await expect(button).toBeEnabled();
    await button.click();
    const [saved] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: t("export.xlsx"), exact: true }).click(),
    ]);
    const file = info.outputPath("view-export-catalog.xlsx");
    await saved.saveAs(file);
    expect(await saved.failure()).toBeNull();
    expect((await readFile(file)).subarray(0, 4)).toEqual(Buffer.from([80, 75, 3, 4]));
    await info.attach("view-export-catalog.xlsx", { path: file });
    await button.click();
    const [csv] = await Promise.all([
      page.waitForEvent("download"),
      page
        .getByRole("menuitem", {
          name: `${t("export.csv")} · ${t("import.sheet.systems")}`,
          exact: true,
        })
        .click(),
    ]);
    const csvPath = info.outputPath("view-export-catalog.csv");
    await csv.saveAs(csvPath);
    expect(await csv.failure()).toBeNull();
    expect(await readFile(csvPath, "utf8")).toContain("ERP");
    await info.attach("view-export-catalog.csv", { path: csvPath });
  });
});
