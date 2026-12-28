/**
 * What somebody wrote and has not saved yet (#568), kept in this browser as the drafts of the `.c4v` editor are
 * (`lib/drafts.ts`): one for each document and version, and one for each place a new document is written for. It holds
 * what the work started from, so a change somebody else made meanwhile is found and nothing is overwritten.
 */
import { refKind } from "@c4visual/api-contract";
import { type CompanyModel, isElementKey, type ModelDocument } from "@c4visual/model";
import { type QueryClient, queryOptions, skipToken } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import type { Drafts, StoredDraft } from "../../lib/drafts";
import { documentLinkQuery } from "../documents/queries";
import type { DocumentValue, Place } from "./document-change";

const Value = z.object({
  name: z.string(),
  place: z.string(),
  kind: z.enum(["work_instruction", "test_case", "system_guide"]),
  targets: z.array(z.object({ target: z.string(), step: z.string() })),
  url: z.string().optional(),
});

const Draft = z.object({
  seed: Value,
  value: Value,
  /** The text the work started from; `null` for a new document or one in another system. */
  base: z.string().nullable(),
  text: z.string(),
  document: z.string().optional(),
});

export interface DocumentDraft {
  readonly seed: DocumentValue;
  readonly value: DocumentValue;
  readonly base: string | null;
  readonly text: string;
  /** Of a draft by the AI (#577): the document it revises, since its slot does not say it. */
  readonly document?: string | undefined;
}

const SLOT = "document ";

/** The key of a draft beside those of the editor, whose are the refs' own names. */
export function draftSlot(currentRef: string, page: readonly (string | undefined)[]): string {
  return `${SLOT}${JSON.stringify([currentRef, ...page.map((part) => part ?? "")])}`;
}

/** The document a slot of `currentRef` is of; `undefined` for a new one, another version and the editor's. */
function documentOf(slot: string, currentRef: string): string | undefined {
  if (!slot.startsWith(SLOT)) return undefined;
  const [ref, page, key] = JSON.parse(slot.slice(SLOT.length)) as string[];
  return ref === currentRef && page === "edit" ? key : undefined;
}

/** What is written on a draft of the AI is kept apart: it never takes the place of what the person began by hand. */
export const aiDraftSlot = (currentRef: string, id: string) => draftSlot(currentRef, ["ai", id]);

/** A text of the AI that was changed in this browser. */
export interface KeptAiDraft extends FoundDraft {
  /** Of the draft on the server, which may be gone. */
  readonly id: string;
  readonly currentRef: string;
  readonly slot: string;
}

/** What this browser keeps of the user's drafts by the AI, the newest first. */
export async function keptAiDrafts(drafts: Drafts, user: string): Promise<KeptAiDraft[]> {
  const found = ((await drafts.list(user)) ?? []).flatMap((stored): KeptAiDraft[] => {
    if (!stored.ref.startsWith(SLOT)) return [];
    const [currentRef, page, id] = JSON.parse(stored.ref.slice(SLOT.length)) as string[];
    const draft = foundIn(stored);
    return page !== "ai" || currentRef === undefined || id === undefined || draft === null
      ? []
      : [{ ...draft, id, currentRef, slot: stored.ref }];
  });
  return found.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
}

export interface FoundDraft {
  readonly draft: DocumentDraft;
  readonly savedAt: string;
}

// From any version of the app: what does not fit is none.
function foundIn(stored: StoredDraft | undefined): FoundDraft | null {
  const read = Draft.safeParse(stored?.changes);
  return stored !== undefined && read.success
    ? { draft: read.data as DocumentDraft, savedAt: stored.savedAt }
    : null;
}

/** The key of `document` in the version today, also under a name of long ago; `undefined` where nothing tells. */
export async function presentKey(
  queryClient: QueryClient,
  currentRef: string,
  document: string,
): Promise<string | undefined> {
  const kind = refKind(currentRef);
  if ((kind !== "main" && kind !== "scenario") || !isElementKey(document, "document"))
    return undefined;
  const scenario = kind === "main" ? undefined : currentRef.slice("scenario/".length);
  const places = await queryClient
    // Without an answer at once the page goes on: nobody waits for a network that is away.
    .fetchQuery({
      ...documentLinkQuery(document, scenario),
      retry: false,
      networkMode: "always",
    })
    .catch(() => undefined);
  return (kind === "main" ? places?.main : places?.scenario)?.document;
}

/**
 * The draft of `document` from before it was renamed, or its department was: it lies under the key the document had
 * then, and moves to the present one. `null`: there is none. Idle while anything of it is unknown.
 */
export function renamedDraftQuery(options: {
  readonly queryClient: QueryClient;
  readonly drafts: Drafts;
  readonly user: string | undefined;
  readonly currentRef: string;
  readonly model: CompanyModel | undefined;
  readonly document: ModelDocument | undefined;
}) {
  const { queryClient, drafts, user, currentRef, model, document } = options;
  const find =
    user === undefined || model === undefined || document === undefined
      ? skipToken
      : async (): Promise<FoundDraft | null> => {
          for (const stored of (await drafts.list(user)) ?? []) {
            const old = documentOf(stored.ref, currentRef);
            if (old === undefined || model.elements[old as ModelDocument["key"]] !== undefined)
              continue;
            const found = foundIn(stored);
            if (found === null) continue;
            if ((await presentKey(queryClient, currentRef, old)) !== document.key) continue;
            const place: Place = document.department ?? "catalog";
            const { seed, value } = found.draft;
            const draft = { ...found.draft, seed: { ...seed, place }, value: { ...value, place } };
            const slot = draftSlot(currentRef, ["edit", document.key]);
            // First the new one: a browser that refuses it keeps the old.
            if (await drafts.replace(user, slot, { ...stored, ref: slot, changes: draft }))
              await drafts.replace(user, stored.ref, undefined);
            return { ...found, draft };
          }
          return null;
        };
  return queryOptions({
    queryKey: ["document-draft", user, currentRef, document?.key],
    queryFn: find,
    networkMode: "always",
    // Once, as the page opens.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
}

/** What this browser keeps in a slot, looked up once; `undefined` while that lasts, `null` for nothing. Untrusted. */
export function useStoredDraft(
  drafts: Drafts,
  user: string | undefined,
  slot: string,
): StoredDraft | null | undefined {
  const [found, setFound] = useState<{
    readonly user: string;
    readonly slot: string;
    readonly draft: StoredDraft | null;
  }>();
  // Another person's session finds nothing of the one before.
  const known = found?.slot === slot && (user === undefined || found.user === user);
  useEffect(() => {
    if (user === undefined || known) return;
    let live = true;
    void drafts.list(user, slot).then((list) => {
      if (!live) return;
      setFound({ user, slot, draft: list?.[0] ?? null });
    });
    return () => {
      live = false;
    };
  }, [drafts, user, slot, known]);
  return known ? found.draft : undefined;
}

/** The draft of a page, looked up once; `undefined` while that lasts, `null` for none. */
export function useFoundDraft(
  drafts: Drafts,
  user: string | undefined,
  slot: string,
): FoundDraft | null | undefined {
  const stored = useStoredDraft(drafts, user, slot);
  return useMemo(() => (stored == null ? stored : foundIn(stored)), [stored]);
}

const WRITE_DELAY = 500;

/**
 * Keeps `draft` half a second after a change, at once when the page goes away, and removes it when there is none.
 * `kept`: whether this browser took it. `stop`: writes nothing more (saved, or signed out). `replaced`: another tab
 * wrote the draft since; the next change here writes this tab's again.
 */
export function useKeptDraft(options: {
  readonly drafts: Drafts;
  readonly user: string | undefined;
  readonly slot: string;
  /** As it is written, so without anything JSON does not keep. */
  readonly draft: object | undefined;
  /** The page started with a stored draft. */
  readonly stored: boolean;
  /**
   * What the page opened with is kept elsewhere (a draft of the AI), so only a change is written: else a second tab that
   * only shows it would take the place of what the first one wrote.
   */
  readonly onlyChanges?: boolean | undefined;
}): {
  readonly kept: boolean;
  readonly replaced: boolean;
  readonly remove: () => Promise<unknown>;
  readonly stop: () => void;
} {
  const { drafts, user, slot, draft } = options;
  const [kept, setKept] = useState(true);
  const [replaced, setReplaced] = useState(false);
  const pending = useRef<{ readonly draft: object | undefined }>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopped = useRef(false);
  const written = useRef(options.stored);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = undefined;
    if (next === undefined || stopped.current || user === undefined) return;
    // Nothing was ever written here: another tab's draft is not this tab's to remove.
    if (next.draft === undefined && !written.current) return;
    written.current = next.draft !== undefined;
    void drafts
      .replace(
        user,
        slot,
        next.draft && {
          user,
          ref: slot,
          base: null,
          savedAt: new Date().toISOString(),
          changes: next.draft,
        },
      )
      .then((worked) => {
        setKept(worked);
        setReplaced(false);
      });
  }, [drafts, user, slot]);
  const content = draft === undefined ? "" : JSON.stringify(draft);
  const untouched = useRef<string | undefined>(options.onlyChanges === true ? content : undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `content` stands for `draft`
  useEffect(() => {
    if (untouched.current === content) return;
    // From here on every state counts, also the first one again.
    untouched.current = undefined;
    pending.current = { draft };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, WRITE_DELAY);
  }, [content, flush]);
  useEffect(() => {
    globalThis.addEventListener("pagehide", flush);
    return () => {
      globalThis.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);
  useEffect(() => {
    if (user === undefined) return;
    return drafts.watch(user, slot, () => setReplaced(written.current));
  }, [drafts, user, slot]);
  const stop = useCallback(() => {
    stopped.current = true;
    clearTimeout(timer.current);
  }, []);
  const remove = useCallback(async () => {
    stop();
    if (user !== undefined) await drafts.replace(user, slot, undefined);
  }, [drafts, user, slot, stop]);
  return { kept, replaced, remove, stop };
}
