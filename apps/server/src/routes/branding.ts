import { ROUTES as API, BRAND_LOGO_PATH, type BrandingResponse } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import type { BrandingConfig } from "../config.ts";
import { apiError } from "../errors.ts";
import { IMAGE_CONTENT_SECURITY_POLICY } from "../web/security-headers.ts";
import { addContractRoute, addRoute, ROUTES } from "./descriptors.ts";

/** The configured branding as the contract's answer; the logo by its versioned same-origin URL. */
export function brandingResponse(branding: BrandingConfig): BrandingResponse {
  return {
    name: branding.name,
    logoUrl: branding.logo === null ? null : `${BRAND_LOGO_PATH}?v=${branding.logo.version}`,
    accent: branding.accent,
  };
}

/**
 * The company branding, from the environment only: `GET /api/v1/branding`
 * (name, logo URL, accent) and `GET /api/v1/branding/logo` (the file read at startup). Both are
 * public, so the sign-in page shows the brand. The logo comes from the app's own origin with the
 * type its content showed, `nosniff` and {@link IMAGE_CONTENT_SECURITY_POLICY}; revalidated on
 * each load (`no-cache` with an ETag), so a new file after a restart shows at once. 404 without a
 * logo.
 */
export function registerBrandingRoutes(
  app: FastifyInstance,
  deps: { readonly branding: BrandingConfig },
): void {
  const { branding } = deps;
  const answer = brandingResponse(branding);
  addContractRoute(app, API.branding, async () => answer);
  addRoute(app, ROUTES.brandLogo, async (request, reply) => {
    const logo = branding.logo;
    if (logo === null) return reply.code(404).send(apiError("not_found", "No logo configured"));
    const etag = `"${logo.version}"`;
    reply.header("cache-control", "no-cache").header("etag", etag);
    if (request.headers["if-none-match"] === etag) return reply.code(304).send();
    return reply
      .header("content-type", logo.contentType)
      .header("content-security-policy", IMAGE_CONTENT_SECURITY_POLICY)
      .send(logo.bytes);
  });
}
