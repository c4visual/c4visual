import { takesReports } from "@c4visual/api-contract";
import type { McpContext, McpDocumentRecord, McpDocumentStanding } from "@c4visual/mcp";
import type { DocumentKey } from "@c4visual/model";
import type { DocumentApprovals } from "../documents/approvals.ts";
import { isDemoOnly } from "../documents/demo-word.ts";
import type { ReaderReportService } from "../reader-reports/service.ts";

// What the MCP tools learn about documents beside their text (ADR-0013 update 2026-12-28): what the pages of the app show, from the same
// functions. **Never a name and never the text of a report:** the services answer people and authors, so each field is picked by hand.

export interface McpDocuments {
  readonly approvals: Pick<DocumentApprovals, "approvalAt" | "statesAt" | "versionsAt">;
  readonly reports: Pick<ReaderReportService, "open">;
  /** `C4V_PUBLIC_URL`, for the addresses of the pages. */
  readonly publicUrl: string;
}

/**
 * Where the web app shows the version `ref`: `<C4V_PUBLIC_URL>/r/<ref>`. Every address the MCP tools answer starts with it. The slashes at the
 * end go in a loop, since `/\/+$/` takes quadratic time on many of them.
 */
export function refPageUrl(publicUrl: string, ref: string): string {
  let end = publicUrl.length;
  while (publicUrl[end - 1] === "/") end -= 1;
  return `${publicUrl.slice(0, end)}/r/${encodeURIComponent(ref)}`;
}

/**
 * The page of a document, a process, a system or a module in the web app, in the version `ref` (a ref name or a commit id, URL-encoded as the web app's
 * router does): `/r/<ref>/e/documents/<key>`, `/r/<ref>/e/<key>`, `/r/<ref>/process/<id>?step=<step>`.
 */
export function appPageUrl(publicUrl: string, ref: string, key: string, step?: string): string {
  const base = refPageUrl(publicUrl, ref);
  if (key.startsWith("element:")) return `${base}/e/${encodeURIComponent(key)}`;
  if (!key.startsWith("process:")) return `${base}/e/documents/${encodeURIComponent(key)}`;
  const page = `${base}/process/${encodeURIComponent(key.slice("process:".length))}`;
  return step === undefined ? page : `${page}?step=${encodeURIComponent(step)}`;
}

/** The part of the `McpContext` that the server's records answer. */
export function mcpDocuments({
  approvals,
  reports,
  publicUrl,
}: McpDocuments): Required<Pick<McpContext, "documentStates" | "documentRecord" | "appPage">> {
  return {
    async documentStates(ref, commit) {
      const states = await approvals.statesAt(ref, commit);
      return new Map<DocumentKey, McpDocumentStanding>(
        // One that is still looked up is left out: it reads `unknown`, never a guess.
        states.flatMap(({ document, state, changed, unsure, demo }) =>
          unsure === true
            ? []
            : [[document, { state, changed, ...(demo === undefined ? {} : { demo }) }]],
        ),
      );
    },

    async documentRecord(ref, commit, document): Promise<McpDocumentRecord> {
      const hasText = document.content !== undefined;
      const [text, versions, open] = await Promise.all([
        approvals.approvalAt(ref, commit, document),
        hasText ? approvals.versionsAt(ref, commit, document) : undefined,
        takesReports(ref) ? reports.open(ref) : undefined,
      ]);
      const { approval, confirmation, standing } = text;
      const [version] = versions?.versions ?? [];
      const here = open?.open.find(({ element }) => element === document.key);
      return {
        // Without an approval only a proposal holds the text (`DocumentTextResponse.approval`).
        ...(hasText ? { state: approval?.state ?? "proposed" } : {}),
        ...(approval === null ? {} : { at: approval.at }),
        ...(standing !== undefined && isDemoOnly(standing) ? { demo: true as const } : {}),
        ...(confirmation === null ? {} : { confirmedAt: confirmation.at }),
        ...(version === undefined ? {} : { version: { commit: version.commit, at: version.at } }),
        changes: (standing?.changes ?? []).map(({ target, step, gone, parts }) => ({
          target,
          ...(step === undefined ? {} : { step }),
          gone,
          parts,
        })),
        ...(open?.accepts !== true
          ? {}
          : {
              reports:
                here === undefined ? { count: 0 } : { count: here.count, latest: here.latest },
            }),
      };
    },

    appPage: (ref, key, step) => appPageUrl(publicUrl, ref, key, step),
  };
}
