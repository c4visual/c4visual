import { ROUTES as API } from "@c4visual/api-contract";
import type { ImportFile } from "@c4visual/import";
import type { FastifyInstance } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Database } from "../db/client.ts";
import {
  commitImport,
  type ImportDependencies,
  importTemplateOf,
  previewImport,
  previewLocalImport,
  proposeImport,
  proposeLocalImport,
} from "../write/imports.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

export interface ImportRouteDependencies extends ImportDependencies {
  readonly db: Database;
}

/** The uploaded file of a request: its name and its decoded bytes. */
function fileOf(file: { readonly name: string; readonly data: string }): ImportFile {
  return { name: file.name, data: new Uint8Array(Buffer.from(file.data, "base64")) };
}

/**
 * The import routes (ADR-0032): `previewImport` (expert, token scope `read`),
 * `commitImport` (expert, `commit`) and `proposeImport` (expert, `propose`), over REST only;
 * and the template download `importTemplate` (viewer and up, `read`), the file as an attachment.
 * A department's import of local tools: `previewLocalImport` (keyuser, `read`) and
 * `proposeLocalImport` (keyuser, `propose`), always a proposal.
 * Handlers translate only: the principal (`principalOf`), the route's transport (`transportOf`),
 * the author (`authorOf` the user) and the decoded file; `write/imports.ts` reads, plans,
 * authorizes, gates and writes. The body limit leaves room for the base64 of a file at
 * `C4V_UPLOAD_MAX_MB`; the reader refuses a larger file with 413 `payload_too_large`.
 */
export function registerImportRoutes(app: FastifyInstance, deps: ImportRouteDependencies): void {
  const bodyLimit = Math.ceil((deps.limits.maxBytes * 4) / 3) + BODY_OVERHEAD;

  addContractRoute(
    app,
    API.previewImport,
    async ({ params, body }, request) => {
      const preview = await previewImport(deps, {
        principal: principalOf(request),
        transport: transportOf(request),
        ref: params.ref,
        file: fileOf(body.file),
        content: body.content,
        excludedRows: body.excludedRows,
        system: body.system,
      });
      request.log.info(
        { ref: params.ref, rows: preview.rows.length, operations: preview.operations },
        "import previewed",
      );
      return preview;
    },
    { bodyLimit },
  );

  addContractRoute(
    app,
    API.commitImport,
    async ({ params, body }, request) => {
      const principal = principalOf(request);
      const committed = await commitImport(deps, {
        principal,
        transport: transportOf(request),
        ref: params.ref,
        file: fileOf(body.file),
        content: body.content,
        excludedRows: body.excludedRows,
        system: body.system,
        expectedHead: body.expectedHead,
        planHash: body.planHash,
        message: body.message,
        author: await authorOf(deps.db, principal.userId),
      });
      request.log.info(
        { ref: params.ref, commit: committed.commit, operations: committed.operations },
        "import committed",
      );
      return committed;
    },
    { bodyLimit },
  );

  addContractRoute(
    app,
    API.proposeImport,
    async ({ params, body }, request) => {
      const principal = principalOf(request);
      const proposal = await proposeImport(deps, {
        principal,
        transport: transportOf(request),
        ref: params.ref,
        file: fileOf(body.file),
        content: body.content,
        excludedRows: body.excludedRows,
        system: body.system,
        base: body.base,
        title: body.title,
        note: body.note,
        author: await authorOf(deps.db, principal.userId),
      });
      request.log.info(
        { ref: params.ref, proposal: proposal.number, commit: proposal.head },
        "import proposed",
      );
      return proposal;
    },
    { bodyLimit },
  );

  addContractRoute(
    app,
    API.previewLocalImport,
    async ({ params, body }, request) => {
      const preview = await previewLocalImport(deps, {
        principal: principalOf(request),
        transport: transportOf(request),
        ref: params.ref,
        file: fileOf(body.file),
        content: body.content,
        excludedRows: body.excludedRows,
        department: body.department,
      });
      request.log.info(
        {
          ref: params.ref,
          department: body.department,
          rows: preview.rows.length,
          operations: preview.operations,
        },
        "local import previewed",
      );
      return preview;
    },
    { bodyLimit },
  );

  addContractRoute(
    app,
    API.proposeLocalImport,
    async ({ params, body }, request) => {
      const principal = principalOf(request);
      const proposal = await proposeLocalImport(deps, {
        principal,
        transport: transportOf(request),
        ref: params.ref,
        file: fileOf(body.file),
        content: body.content,
        excludedRows: body.excludedRows,
        department: body.department,
        base: body.base,
        title: body.title,
        note: body.note,
        author: await authorOf(deps.db, principal.userId),
      });
      request.log.info(
        {
          ref: params.ref,
          department: body.department,
          proposal: proposal.number,
          commit: proposal.head,
        },
        "local import proposed",
      );
      return proposal;
    },
    { bodyLimit },
  );

  addContractRoute(app, API.importTemplate, async ({ params, query }, request, reply) => {
    const file = await importTemplateOf(deps, {
      principal: principalOf(request),
      transport: transportOf(request),
      ref: params.ref,
      query,
    });
    request.log.info({ ref: params.ref, format: query.format }, "import template downloaded");
    return reply
      .code(200)
      .header("content-type", file.contentType)
      .header("content-disposition", attachment(file.fileName))
      .header("cache-control", "private, no-store")
      .send(Buffer.from(file.data));
  });
}

/**
 * `Content-Disposition` of a download. The template's names are ASCII (`importTemplate`: the
 * i18n prefix and kind and the ref as `[A-Za-z0-9._-]`); anything else would become `_`.
 */
function attachment(fileName: string): string {
  return `attachment; filename="${fileName.replaceAll(/[^A-Za-z0-9._-]/gu, "_")}"`;
}
