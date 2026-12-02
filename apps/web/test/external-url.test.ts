import { describe, expect, test } from "vitest";
import { externalHttpHref } from "../src/features/element/external-url";

describe("maintained URL navigation boundary", () => {
  test.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "mailto:someone@example.invalid",
    "file:///C:/temp/file",
    "//example.invalid",
    "/relative",
    "",
    "not a URL",
  ])("no active link for %s", (value) => {
    expect(externalHttpHref(value)).toBeUndefined();
  });
  test.each(["https://erp.example.invalid/path?q=1#about", "http://intranet.example.invalid/wiki"])(
    "absolute HTTP(S) stays navigable: %s",
    (value) => {
      expect(externalHttpHref(value)).toBe(value);
    },
  );
});
