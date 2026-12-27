import { createHash } from "node:crypto";
import {
  type ConfirmDocumentResponse,
  type DocumentApprovalState,
  type DocumentStanding,
  refKind,
} from "@c4visual/api-contract";
import { documentFacts, type ModelDocument } from "@c4visual/model";
import { eq } from "drizzle-orm";
import { hasKeyUser } from "../auth/department-keyusers.ts";
import type { AuthContext } from "../auth/grants.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import { documentConfirmations, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { RecordAudit } from "../write/audit.ts";
import type { DocumentApprovals, TextApproval } from "./approvals.ts";
import type { Compiled } from "./standing.ts";

// „Gilt weiterhin“ (#571): a person says that a text still holds for its step as it is now. App data, so no
// `authorizeChange`: no file changes. This service is the one writer of `document_confirmations`.

export interface DocumentConfirmationsDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly approvals: DocumentApprovals;
  readonly recordAudit: RecordAudit;
  readonly now?: () => Date;
}

/** Who asks: from a login session, or with a token, which confirms nothing. */
type Person = Pick<AuthContext, "userId" | "role" | "departments" | "via" | "tokenId">;

export class DocumentConfirmations {
  private readonly deps: DocumentConfirmationsDeps;

  constructor(deps: DocumentConfirmationsDeps) {
    this.deps = deps;
  }

  /** How a text stands, and what the click has to send when `person` may confirm it. */
  async standingFor(
    ref: string,
    compiled: Compiled,
    document: ModelDocument,
    text: TextApproval,
    person: Person,
  ): Promise<DocumentStanding> {
    const { standing } = text;
    const noKeyUser = await this.lacksKeyUser(document);
    const says = isBranch(ref) ? wordOf(person, document, noKeyUser) : undefined;
    return {
      changes: (standing?.changes ?? []).map(({ row: _, ...change }) => ({
        ...change,
        parts: change.parts.map((part) => ({
          ...part,
          facts: part.facts.map(({ fact, before, after }) => ({
            fact,
            before: [...before],
            after: [...after],
          })),
        })),
      })),
      confirmation: text.confirmation,
      comparable: standing?.comparable ?? true,
      noKeyUser,
      confirm: says !== undefined && isOpen(text, says) ? sealOf(compiled, document, text) : null,
    };
  }

  /**
   * Records that the text of `document` still holds in the head of `ref`. `confirm` is what the page was given: it
   * stands for the text and the facts the person saw, so a change since then is refused. A step that changes right after
   * is no matter: the record holds the facts and the commit of now, and the mark comes back by itself.
   */
  async confirm(
    ref: string,
    compiled: Compiled & { readonly commit: string },
    document: ModelDocument,
    person: Person,
    confirm: string,
  ): Promise<ConfirmDocumentResponse> {
    const { db, approvals } = this.deps;
    const says = wordOf(person, document, await this.lacksKeyUser(document));
    if (says === undefined || person.via !== "session") {
      throw new ApiProblem(
        "forbidden",
        "Only a KeyUser of the owning department confirms this document, or an Expert where there is none",
        { reason: "department" },
      );
    }
    const { content } = document;
    const { commit } = compiled;
    const text = await approvals.approvalAt(ref, commit, document);
    if (content === undefined || text.approval === null) {
      throw new ApiProblem("conflict", "This document has no text here", { reason: "no-text" });
    }
    const answer = ({ approval, confirmation }: TextApproval) => ({
      document: document.key,
      commit,
      approval: approval as NonNullable<typeof approval>,
      confirmation,
    });
    const seal = sealOf(compiled, document, text);
    const open = isOpen(text, says);
    // Not open for the same text and step: somebody was quicker, or it is a second click.
    if (!open && textSealed(confirm) === textSealed(seal)) return answer(text);
    if (!open || confirm !== seal) {
      throw new ApiProblem("conflict", "The text or its step changed since the page was loaded", {
        reason: "changed",
      });
    }
    const [user] = await db
      .select({ displayName: users.displayName, subject: users.subject })
      .from(users)
      .where(eq(users.id, person.userId));
    await db.transaction(async (tx) => {
      const stored = await tx
        .insert(documentConfirmations)
        .values({
          document: document.key,
          content,
          commit,
          state: says,
          personId: person.userId,
          personName: user?.displayName ?? user?.subject ?? "",
          at: this.deps.now?.() ?? new Date(),
          facts: documentFacts(compiled.model, compiled.stepSequences, document),
        })
        .onConflictDoNothing()
        .returning({ id: documentConfirmations.id });
      if (stored.length === 0) return;
      await this.deps.recordAudit(
        {
          type: "document-confirmation",
          actor: { userId: person.userId, tokenId: null, transport: "rest" },
          document: document.key,
          state: says,
          ref,
          commit,
        },
        tx,
      );
    });
    approvals.recordsChanged();
    return answer(await approvals.approvalAt(ref, commit, document));
  }

  private async lacksKeyUser({ department }: ModelDocument): Promise<boolean> {
    return department !== undefined && !(await hasKeyUser(this.deps.db, idOf(department)));
  }
}

const idOf = (department: string) => department.slice("org:".length);

const isBranch = (ref: string) => refKind(ref) === "main" || refKind(ref) === "scenario";

/**
 * How a text reads once `person` confirmed it, `undefined` when they may not (ADR-0049 §7, ADR-0051 §4): „Freigegeben“ by
 * a KeyUser of the owning department, and by an Expert for a document of the catalog; „Übernommen“ by an Expert for a
 * department that has no KeyUser.
 */
export function wordOf(
  { role, departments, via }: Pick<Person, "role" | "departments" | "via">,
  { department }: Pick<ModelDocument, "department">,
  noKeyUser: boolean,
): DocumentApprovalState | undefined {
  if (via !== "session" || role === null) return undefined;
  const expert = hasRole(role, "expert");
  if (department === undefined) return expert ? "approved" : undefined;
  if (departments.includes(idOf(department))) return "approved";
  return expert && noKeyUser ? "taken-over" : undefined;
}

/** Whether the word of somebody would change anything: something is different, or nobody of theirs has approved yet. */
function isOpen({ approval, standing }: TextApproval, says: DocumentApprovalState): boolean {
  if (approval === null || standing === undefined) return false;
  return standing.changes.length > 0 || (approval.state === "taken-over" && says === "approved");
}

/**
 * Stands for a text with the facts it is confirmed for, and for what was shown as gone; elements by their keys, so a key
 * renamed while the page is open refuses the click, which one more look settles.
 */
export function sealOf(
  { model, stepSequences }: Compiled,
  document: ModelDocument,
  { standing }: Pick<TextApproval, "standing">,
): string {
  const facts = documentFacts(model, stepSequences, document).map(({ target, step, parts }) => [
    target,
    step ?? null,
    parts.map((part) => [
      part.step ?? null,
      part.facts.map(({ fact, key, name }) => [fact, key ?? name ?? null]),
    ]),
  ]);
  const gone = (standing?.changes ?? []).flatMap(({ target, step, parts }) =>
    parts
      .filter(({ state }) => state === "gone")
      .map((part) => [target, step ?? null, part.step ?? null]),
  );
  const hash = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("base64url");
  return `${hash([document.content, facts])}.${hash(gone)}`;
}

/** The part of a seal that stands for the text and the facts. */
const textSealed = (seal: string) => seal.split(".")[0];
