/**
 * What somebody wrote and has not saved yet (#568), kept in this browser as the drafts of the `.c4v` editor are
 * (`lib/drafts.ts`): one for each document and version, and one for each place a new document is written for. It holds
 * what the work started from, so a change somebody else made meanwhile is found and nothing is overwritten.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { Drafts } from "../../lib/drafts";
import type { DocumentValue } from "./document-change";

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
});

export interface DocumentDraft {
  readonly seed: DocumentValue;
  readonly value: DocumentValue;
  readonly base: string | null;
  readonly text: string;
}

/** The key of a draft beside those of the editor, whose are the refs' own names. */
export function draftSlot(currentRef: string, page: readonly (string | undefined)[]): string {
  return `document ${JSON.stringify([currentRef, ...page.map((part) => part ?? "")])}`;
}

export interface FoundDraft {
  readonly draft: DocumentDraft;
  readonly savedAt: string;
}

/** The draft of a page, looked up once; `undefined` while that lasts, `null` for none. */
export function useFoundDraft(
  drafts: Drafts,
  user: string | undefined,
  slot: string,
): FoundDraft | null | undefined {
  const [found, setFound] = useState<{
    readonly slot: string;
    readonly draft: FoundDraft | null;
  }>();
  const known = found?.slot === slot;
  useEffect(() => {
    if (user === undefined || known) return;
    let live = true;
    void drafts.list(user, slot).then((list) => {
      if (!live) return;
      const stored = list?.[0];
      // From any version of the app: what does not fit is none.
      const read = Draft.safeParse(stored?.changes);
      setFound({
        slot,
        draft:
          stored !== undefined && read.success
            ? { draft: read.data as DocumentDraft, savedAt: stored.savedAt }
            : null,
      });
    });
    return () => {
      live = false;
    };
  }, [drafts, user, slot, known]);
  return known ? found.draft : undefined;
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
  readonly draft: DocumentDraft | undefined;
  /** The page started with a stored draft. */
  readonly stored: boolean;
}): {
  readonly kept: boolean;
  readonly replaced: boolean;
  readonly remove: () => Promise<unknown>;
  readonly stop: () => void;
} {
  const { drafts, user, slot, draft } = options;
  const [kept, setKept] = useState(true);
  const [replaced, setReplaced] = useState(false);
  const pending = useRef<{ readonly draft: DocumentDraft | undefined }>(undefined);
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: `content` stands for `draft`
  useEffect(() => {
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
