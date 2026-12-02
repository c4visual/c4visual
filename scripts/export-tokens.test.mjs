// The standalone SVG renderer inlines approved tokens without importing CSS/DOM.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { EXPORT_THEMES } from "../packages/views/src/export/themes.ts";

test("standalone SVG palettes equal the current approved light and dark CSS tokens", () => {
  const css = readFileSync(
    new URL("../packages/diagram-ui/src/theme/tokens.css", import.meta.url),
    "utf8",
  );
  for (const theme of ["light", "dark"]) {
    const block = css.split(theme === "light" ? ":root {" : ".dark {")[1]?.split("}")[0] ?? "";
    const values = Object.fromEntries(
      [...block.matchAll(/--c4v-([\w-]+):\s*([^;]+);/gu)].map((m) => [m[1], m[2]]),
    );
    for (const [key, value] of Object.entries(EXPORT_THEMES[theme]))
      expect(value, key).toBe(values[key]);
  }
});
