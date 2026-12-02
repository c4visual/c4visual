# Curated static help

`web/help.ts` reads only the build's `webDir/help/manifest.json`, version 1, with a bounded list of
named HTML/CSS/PNG outputs. It rejects unsafe/unknown types, duplicate names, missing files and
canonical paths/symlinks escaping the web/help root; an invalid manifest disables the whole help
set. The manifest is not public. `web/spa.ts` serves only exact raw named paths (no request-path
decoding), GET/HEAD with no-cache/ETag and the existing security headers. Unknown `/help/*`,
internal paths and traversal get real JSON 404s, not index.html; the normal client-route fallback
elsewhere is unchanged. The source and output are public user documentation, never the company
repository, model, session or interview data. No extra environment variable or Markdown parser
runs in the server. Docker already copies the web distribution containing these artifacts.

`test/spa.test.ts` verifies actual named HTML/CSS/images, HEAD/revalidation, unknown/internal and
raw HTTP traversal, and unsafe-manifest closure; inject normalizes dot segments, so attack URLs
use its existing node:http rawGet fixture. `scripts/help-assets.test.mjs` verifies all generated
public filenames against the loader. Build-only source curation and language policy belong to
apps/web's help guidance. Reading help requires no IdP, AI, external renderer or new auth right.
