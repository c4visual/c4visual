import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRAND_LOGO_PATH, BrandingResponse, ROUTES } from "@c4visual/api-contract";
import { afterAll, describe, expect, test } from "vitest";
import { loadConfig } from "../src/config.ts";
import { brandingResponse } from "../src/routes/branding.ts";
import {
  CONTENT_SECURITY_POLICY,
  IMAGE_CONTENT_SECURITY_POLICY,
} from "../src/web/security-headers.ts";
import { useTestServer } from "./helpers.ts";

// The company branding: `GET /api/v1/branding` answers the name, the logo's
// URL and the accent from the environment, each null when unset, without a session (the sign-in
// page shows it). The logo comes from the app's own origin, typed by its content, with `nosniff`
// and a policy that allows the image nothing.

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect/></svg>\n';
const BRANDING = ROUTES.branding.path;

const dir = mkdtempSync(join(tmpdir(), "c4v-branding-routes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The branding as the server reads it at startup from the three variables. */
function brandingFrom(env: Record<string, string>) {
  return loadConfig({
    DATABASE_URL: "postgres://test@localhost/test",
    C4V_SESSION_SECRET: "s".repeat(32),
    ...env,
  }).branding;
}

const startServer = useTestServer({ warm: true });

describe("the branding routes", () => {
  test("with the three settings: name, logo URL and accent; the logo from the app's origin", async () => {
    const logoFile = join(dir, "logo.svg");
    writeFileSync(logoFile, SVG);
    const branding = brandingFrom({
      C4V_BRAND_NAME: "Muster Fertigung GmbH",
      C4V_BRAND_LOGO_FILE: logoFile,
      C4V_BRAND_ACCENT: "#005a9c",
    });
    const { app } = await startServer({ config: { branding } });

    // No session, no cookie: the sign-in page reads it.
    const response = await app.inject({ method: "GET", url: BRANDING });
    expect(response.statusCode).toBe(200);
    const body = BrandingResponse.parse(response.json());
    expect(body).toEqual({
      name: "Muster Fertigung GmbH",
      logoUrl: `${BRAND_LOGO_PATH}?v=${branding.logo?.version}`,
      accent: "#005a9c",
    });
    expect(response.headers["content-security-policy"]).toBe(CONTENT_SECURITY_POLICY);

    const logo = await app.inject({ method: "GET", url: body.logoUrl ?? "" });
    expect(logo.statusCode).toBe(200);
    expect(logo.body).toBe(SVG);
    expect(logo.headers).toMatchObject({
      "content-type": "image/svg+xml",
      "content-security-policy": IMAGE_CONTENT_SECURITY_POLICY,
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
      "cache-control": "no-cache",
      etag: `"${branding.logo?.version}"`,
    });
    expect(IMAGE_CONTENT_SECURITY_POLICY).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox",
    );
    const again = await app.inject({
      method: "GET",
      url: BRAND_LOGO_PATH,
      headers: { "if-none-match": String(logo.headers.etag) },
    });
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe("");
  });

  test("without them every field is null, and there is no logo", async () => {
    const { app } = await startServer();
    const response = await app.inject({ method: "GET", url: BRANDING });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ name: null, logoUrl: null, accent: null });
    const logo = await app.inject({ method: "GET", url: BRAND_LOGO_PATH });
    expect(logo.statusCode).toBe(404);
    expect(logo.json()).toMatchObject({ code: "not_found" });
    // The app's own policy on the JSON 404: only the logo gets the image policy.
    expect(logo.headers["content-security-policy"]).toBe(CONTENT_SECURITY_POLICY);
  });

  test("a PNG logo is served as a PNG", () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    const logoFile = join(dir, "logo.png");
    writeFileSync(logoFile, png);
    const branding = brandingFrom({ C4V_BRAND_LOGO_FILE: logoFile });
    expect(branding.logo?.contentType).toBe("image/png");
    expect(brandingResponse(branding)).toEqual({
      name: null,
      logoUrl: `${BRAND_LOGO_PATH}?v=${branding.logo?.version}`,
      accent: null,
    });
  });
});
