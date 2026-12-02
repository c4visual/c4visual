// the deployment serves the app shell and its assets with the security headers
// (apps/server/src/web/security-headers.ts pins the exact policy). The fixture of every view test
// fails on a CSP violation, so the views prove the policy still lets the app work.
import type { APIResponse } from "@playwright/test";
import { expect, test } from "./support/test";

function expectSecurityHeaders(response: APIResponse) {
  const headers = response.headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toContain("default-src 'self'");
  expect(headers["content-security-policy"]).not.toContain("unsafe-eval");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("same-origin");
}

test("the app shell and its assets carry the CSP, nosniff and the Referrer-Policy", async ({
  request,
}) => {
  const shell = await request.get("/r/main/landscape");
  expect(shell.status()).toBe(200);
  expectSecurityHeaders(shell);

  const html = await shell.text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  expect(assets.length).toBeGreaterThan(0);
  for (const asset of assets.slice(0, 3)) {
    const response = await request.get(asset ?? "");
    expect(response.status(), asset).toBe(200);
    expectSecurityHeaders(response);
  }
});
