/** Knowledge sources (ADR-0053, #660): the queries and writes of a system's or module's page. */
import {
  type ChangeKnowledgeFileRequest,
  type KnowledgeChange,
  type KnowledgeFile,
  type KnowledgeFilesResponse,
  type KnowledgeMaintenance,
  type KnowledgeOpenState,
  type KnowledgeSeenAnswers,
  type KnowledgeSource,
  type KnowledgeSourceFacts,
  type KnowledgeStateResponse,
  type OpenKnowledgeFilesRequest,
  ROUTES,
  refKind,
  roleAllows,
} from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiRequestError, callApi, isOutcomeUnknown, useSession } from "../../lib/api";
import { type LostSave, saveSeen } from "../../lib/changed-meanwhile";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { refreshWaiting } from "../waiting/queries";
import { type AsSeen, asSeen, holds, type SeenField } from "./as-seen";
import { FileQueue, type FileQueueApi, NO_QUEUE } from "./file-queue";

export const KNOWLEDGE_KEY = ["knowledge-sources"] as const;

const FILLING_MS = 3000;
/** While files are still to be sent, which may take a person hours: another tab may send them. */
const WAITING_MS = 10_000;

/** Every version shows what is stored today; the ref only tells the demo company, which has none. */
export const knowledgeSourcesQuery = (ref: string, element: ElementKey) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "list", ref, element],
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeSources, { query: { ref, element }, signal }),
    // While something comes in, its numbers grow and its end shows without a reload.
    refetchInterval: ({ state }) =>
      state.data?.sources.some(isGrowing) === true ? FILLING_MS : false,
  });

/** Whether a new state of it still grows by itself. Files wait for a person for hours; their own query looks after them. */
const isGrowing = ({ details }: KnowledgeSource) =>
  details?.kind !== "files" && details?.maintenance?.open?.status === "filling";

/** The files of a prepared state. While one is read its numbers grow, and between two of them the next one is on its way. */
export const knowledgeFilesQuery = (id: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "files", id],
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeFiles, { params: { id }, signal }),
    refetchInterval: ({ state }) => {
      const files = state.data?.open?.files ?? [];
      if (files.some(({ status }) => status === "reading")) return FILLING_MS;
      return files.some(({ status }) => status === "waiting") ? WAITING_MS : false;
    },
  });

export const knowledgeStateQuery = (id: string, state: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "state", id, state],
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeState, { params: { id }, signal }),
  });

/** The pages behind one number of the report, in parts. */
export const knowledgeChangesQuery = (id: string, state: string, what: KnowledgeChange) =>
  infiniteQueryOptions({
    queryKey: [...KNOWLEDGE_KEY, "changes", id, state, what],
    queryFn: ({ signal, pageParam }) =>
      callApi(ROUTES.knowledgeChanges, {
        params: { id },
        query: { what, ...(pageParam === null ? {} : { after: pageParam }) },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: ({ next }) => next,
  });

/** One source by the id in the address of its pages, wherever it hangs today. */
export const knowledgeSourceQuery = (id: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "one", id],
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeSource, { params: { id }, signal }),
    // Whoever looks into a state that grows sees its end without a reload.
    refetchInterval: ({ state }) =>
      state.data !== undefined && isGrowing(state.data) ? FILLING_MS : false,
  });

/** What is read of a source: the state in use, or with `prepared` the one nobody has decided on. */
export interface KnowledgeReading {
  readonly source: string;
  readonly prepared: boolean;
}

const which = ({ prepared }: KnowledgeReading) => (prepared ? { prepared: true as const } : {});

/** The pages below `parent`, without it the top, in parts. */
export const knowledgeLevelQuery = (reading: KnowledgeReading, parent: string | undefined) =>
  infiniteQueryOptions({
    queryKey: [...KNOWLEDGE_KEY, "level", reading.source, reading.prepared, parent ?? null],
    queryFn: ({ signal, pageParam }) =>
      callApi(ROUTES.knowledgeTree, {
        params: { id: reading.source },
        query: {
          ...which(reading),
          ...(parent === undefined ? {} : { parent }),
          ...(pageParam === null ? {} : { after: pageParam }),
        },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: ({ next }) => next,
  });

export const knowledgePageQuery = (reading: KnowledgeReading, page: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "page", reading.source, reading.prepared, page],
    queryFn: ({ signal }) =>
      callApi(ROUTES.knowledgePage, {
        params: { id: reading.source, page },
        query: which(reading),
        signal,
      }),
  });

/** Which page in use a page of the prepared state is compared with. */
export const knowledgePageInUseQuery = (source: string, page: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "page-in-use", source, page],
    queryFn: ({ signal }) =>
      callApi(ROUTES.knowledgePageInUse, { params: { id: source, page }, signal }),
  });

/** What the page offers: `maintains` sees what is prepared, `edits` changes something, here and in this mode. */
export function useKnowledgeRights(ref: string) {
  const session = useSession().data;
  const { audience } = useAudience();
  const maintains =
    session?.publicDemo !== true &&
    roleAllows(ROUTES.createKnowledgeSource.role, session?.role) &&
    refKind(ref) !== "demo";
  const kind = refKind(ref);
  return {
    maintains,
    edits: maintains && showsEditEntries(audience) && (kind === "main" || kind === "scenario"),
  };
}

/** The two questions of ADR-0053 §6. */
export interface KnowledgeAnswers {
  readonly basis: NonNullable<KnowledgeMaintenance["basis"]>["basis"];
  readonly text: string;
  readonly ai: boolean;
}

/** Somebody else has answered since the window was opened, so nothing was written: with the source as it is now. */
export class AnsweredSince extends Error {
  readonly now: KnowledgeSource;
  constructor(now: KnowledgeSource) {
    super("knowledge_answers_changed");
    this.now = now;
  }
}

/** Whether somebody else has answered since. */
export const saysOtherAnswers = (error: unknown): boolean =>
  error instanceof ApiRequestError && error.code === "knowledge_answers_changed";

/** Does `work` for a source, and says what holds by now when that is what it was refused for: the window is busy until it can show it. Without an answer to that the refusal stays what it is. */
async function againstSeen<T>(id: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!saysOtherAnswers(error)) throw error;
    const now = await callApi(ROUTES.knowledgeSource, { params: { id } }).catch(() => undefined);
    throw now === undefined ? error : new AnsweredSince(now);
  }
}

/** A „Nein“ on AI somebody has clicked. */
export interface SaidNo {
  readonly onSaid: () => void;
}

/** Says it by itself. Not against what the window saw: it is never refused, and depends on nothing the page believes to be stored (#1059). */
async function sayNo(id: string, { onSaid }: SaidNo): Promise<KnowledgeSource> {
  const stored = await callApi(ROUTES.setKnowledgeAi, { params: { id }, body: { ai: false } });
  onSaid();
  return stored;
}

/**
 * Prepares something with answers (`work`), after a „Nein“ that was clicked: that is a request of its own, so it is saved whatever becomes of the files (#1045). `work` is `undefined` when
 * there is nothing to send yet, since a file is too large or a field is empty.
 */
async function afterNo<T>(
  id: string,
  no: SaidNo | undefined,
  work: (() => Promise<T>) | undefined,
): Promise<T | undefined> {
  if (no !== undefined) await sayNo(id, no);
  return work && againstSeen(id, work);
}

export interface SaveSource {
  readonly ref: string;
  readonly element: ElementKey;
  /** The stored source and what the window saw of it; without one it is named now. */
  readonly source: { readonly id: string; readonly seen: AsSeen } | undefined;
  readonly facts: KnowledgeSourceFacts;
  readonly answers: KnowledgeAnswers;
  /** What the person has answered or typed, also when it is the same as before. */
  readonly touched: ReadonlySet<SeenField>;
  readonly no: SaidNo | undefined;
}

/**
 * Saves only what the person has changed against what they saw, step by step, and says so with each: the server refuses what somebody else has changed since. `onStep` gets the source and
 * what counts as seen after each step: **for that step only**, or an answer somebody else has given meanwhile would look like one this person wants to change (#1015). When a later step
 * fails, trying again goes on from there and does not name the source a second time.
 *
 * **A „Nein“ the person has given goes first and by itself**, also when it stood there before: it takes something away, so it must not wait for a step that may be refused or fail
 * (#1040). A „Ja“ that was clicked comes last, also when it stood there before: the page may only believe so. The „Nein“ nobody has clicked
 * answers a question that is still open, last and as `preselected`: the server refuses it when somebody has answered since (#1059).
 */
export async function saveSource(
  { ref, element, source, facts, answers, touched, no }: SaveSource,
  onStep: (source: NonNullable<SaveSource["source"]>) => void,
): Promise<void> {
  let at = source;
  const step = (next: NonNullable<SaveSource["source"]>) => {
    at = next;
    onStep(next);
    return next;
  };
  if (at === undefined) {
    const { id } = await callApi(ROUTES.createKnowledgeSource, {
      body: { ...facts, ref, element },
    });
    at = step({ id, seen: { facts, basis: null, ai: null } });
  }
  const { id } = at;
  const params = { id };
  await againstSeen(id, async () => {
    let { seen } = at as NonNullable<SaveSource["source"]>;
    let stored: KnowledgeSource | undefined;
    const { ai } = answers;
    if (no !== undefined) {
      stored = await sayNo(id, no);
      seen = step({ id, seen: { ...seen, ai: false } }).seen;
    }
    if (JSON.stringify(seen.facts) !== JSON.stringify(facts)) {
      stored = await callApi(ROUTES.updateKnowledgeSource, {
        params,
        body: { ...facts, seen: seen.facts },
      });
      const now = asSeen(stored);
      // Of what the person has put back to what it was, the server says what somebody else has made of it: that is not seen yet, and told below.
      const other = Object.entries(seen.facts).filter(
        ([field]) =>
          touched.has(field as SeenField) && !holds(field as SeenField, { facts, answers }, now),
      );
      seen = step({
        id,
        seen: { ...seen, facts: { ...now.facts, ...Object.fromEntries(other) } },
      }).seen;
    }
    const basis = { basis: answers.basis, text: answers.text };
    if (seen.basis?.basis !== basis.basis || seen.basis.text !== basis.text) {
      stored = await callApi(ROUTES.setKnowledgeBasis, {
        params,
        body: { ...basis, seen: seen.basis },
      });
      seen = step({ id, seen: { ...seen, basis } }).seen;
    }
    if (no === undefined && (touched.has("ai") || seen.ai !== ai)) {
      const body = { ai, seen: seen.ai, ...(ai ? {} : { preselected: true as const }) };
      stored = await callApi(ROUTES.setKnowledgeAi, { params, body });
      step({ id, seen: { ...seen, ai } });
    }
    // Nothing the person has touched is lost without a word, also what was not sent because it stood there before.
    const now = stored && asSeen(stored);
    if (stored && now && [...touched].some((field) => !holds(field, { facts, answers }, now)))
      throw new AnsweredSince(stored);
  });
}

/** The file broke off on its way, and so did every new try. */
export class FileLost extends Error {}

/** Nobody knows whether the file arrived, and one is being read: maybe this one. */
export class FileUnsure extends Error {}

const TRIES = 3;
const BROKEN_MS = 2000;

/** Sends the bytes to their place. A connection that broke says nothing, nor does a proxy in between, and the file is as lost as when the server says so. */
async function isLost(place: string, file: Blob, pauseMs: number): Promise<boolean> {
  try {
    return (await callApi(ROUTES.sendKnowledgeFile, { params: { place }, file })).lost;
  } catch (error) {
    if (!isOutcomeUnknown(error)) throw error;
    // The server needs a moment to see it, too, and to let go of the place.
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
    return true;
  }
}

/**
 * Brings the file of a dictionary in. It passes through the server and nobody keeps it, so a file that broke off is sent once more from here, where it
 * still is.
 */
export async function sendDictionary(
  input: {
    readonly source: string;
    readonly file: Blob;
    readonly answers: KnowledgeAnswers;
    /** What the window saw: the same for each new try, since somebody may answer between two of them. */
    readonly seen: KnowledgeSeenAnswers | undefined;
  },
  pauseMs = BROKEN_MS,
): Promise<void> {
  const { source, file, answers, seen } = input;
  for (let tried = 0; tried < TRIES; tried++) {
    const { place } = await callApi(ROUTES.placeDictionaryFile, {
      params: { id: source },
      body: { ...answers, bytes: file.size, ...(seen === undefined ? {} : { seen }) },
    }).catch((error: unknown) => {
      const isBusy = error instanceof ApiRequestError && error.code === "knowledge_busy";
      throw tried > 0 && isBusy ? new FileUnsure() : error;
    });
    if (!(await isLost(place, file, pauseMs))) return;
  }
  throw new FileLost();
}

/** The queues of this page by source. They stay while somebody reads on elsewhere in the app. */
const queues = new Map<string, FileQueue>();
const listeners = new Set<() => void>();

const queueApi: FileQueueApi = {
  list: (id) => callApi(ROUTES.knowledgeFiles, { params: { id } }),
  place: async (id, file, body) => {
    const params = { id, file };
    try {
      return (await callApi(ROUTES.placeKnowledgeFile, { params, body })).place;
    } catch (error) {
      // A server that went back to a version before 0.6.5 does not know `leftOut`, and this page is still open.
      if (!(error instanceof ApiRequestError && error.code === "bad_request")) throw error;
      const { leftOut: _, ...known } = body;
      return (await callApi(ROUTES.placeKnowledgeFile, { params, body: known })).place;
    }
  },
  isLost: (place, file) => isLost(place, file, BROKEN_MS),
};

/** What this page sends for a source, and the ways to give it files. `prepared`: the state on the screen; what the queue has for another one is not shown for it. */
export function useFileQueue(source: string, prepared?: string) {
  const client = useQueryClient();
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
  const state = useSyncExternalStore(subscribe, () => queues.get(source)?.state ?? NO_QUEUE);
  const queue = () => {
    const known = queues.get(source);
    if (known !== undefined) return known;
    const made = new FileQueue(source, queueApi, () => {
      for (const listener of listeners) listener();
      void client.invalidateQueries({ queryKey: [...KNOWLEDGE_KEY, "files", source] });
      // Decided on somewhere else: the card still shows that state.
      if (made.state.unsent.length > 0)
        void client.invalidateQueries({ queryKey: [...KNOWLEDGE_KEY, "list"] });
    });
    queues.set(source, made);
    return made;
  };
  const isOther =
    prepared !== undefined && state.prepared !== undefined && state.prepared !== prepared;
  return {
    state: isOther ? NO_QUEUE : state,
    /** Files were chosen here for a state that is not the one on the screen any more. */
    isOther,
    add: (...args: Parameters<FileQueue["add"]>) => queue().add(...args),
    again: (...args: Parameters<FileQueue["again"]>) => queue().again(...args),
    takeBack: (name: string) => queue().takeBack(name),
    goOn: () => queue().goOn(),
    /** The state was used or refused: its files are nobody's any more. */
    end: () => {
      queues.get(source)?.stop();
      queues.delete(source);
    },
  };
}

/** A prepared state as somebody looks at it: after another change it is another one. */
type Moment = Pick<KnowledgeOpenState, "id" | "changedAt">;

/** Before what is behind is asked for once more: at once, then with a pause. After the last one the page says that it does not fit together, and a person asks. */
export const APART_PAUSES: readonly number[] = [0, 500, 3000];

/**
 * Whether all that is known of a prepared state is about the same one at the same moment (#998). The card, its details, its files and what holds it back are loaded apart, so a question
 * could name the files of one and send another. Whatever is behind is loaded again, a few times: two that keep passing each other must not go round for ever. An answer that is not there says
 * nothing: whoever needs it asks for it. `files`: `null` when there is no prepared state of files any more, so somebody has decided. `updates`: the state that answer was about, which cannot say its moment; `undefined` also from a server before 0.6.7, which does not say it at all.
 */
export function useOneState(
  source: string,
  card: Moment,
  others: {
    readonly state: Moment | undefined;
    readonly files: Moment | null | undefined;
    readonly updates: string | null | undefined;
    /** More comes in all the time, so nothing agrees for long and nobody can use it yet: only the card follows the files. */
    readonly isGrowing: boolean;
  },
): { readonly isOne: boolean; readonly isStuck: boolean; readonly reload: () => void } {
  const client = useQueryClient();
  const [tries, setTries] = useState(0);
  const isSame = (one: Moment | null | undefined) =>
    one === undefined || (one?.id === card.id && one.changedAt === card.changedAt);
  const { state, files, updates, isGrowing } = others;
  const isOlder = (one: Moment | null | undefined) => one != null && one.changedAt < card.changedAt;
  const behind = isGrowing
    ? undefined
    : !isSame(state)
      ? isOlder(state)
        ? "state"
        : "list"
      : !isSame(files)
        ? isOlder(files)
          ? "files"
          : "list"
        : updates !== undefined && updates !== card.id
          ? // Nobody can say which of the two is.
            "both"
          : undefined;
  const isThere = state !== undefined;
  const grown = isGrowing ? files?.changedAt : undefined;
  useEffect(() => {
    if (grown !== undefined && grown > card.changedAt)
      void client.invalidateQueries({ queryKey: [...KNOWLEDGE_KEY, "list"] });
  }, [client, grown, card.changedAt]);
  useEffect(() => {
    if (behind === undefined) {
      // Not while the details of a newer card are still on their way: they may be behind again.
      if (isThere) setTries(0);
      return;
    }
    const pause = APART_PAUSES[tries];
    if (pause === undefined) return;
    let isOver = false;
    const timer = setTimeout(async () => {
      const all = [["list"], ["state", source], ["files", source], ["updates", source]];
      // From the second time on all of them: a clock that was set back makes the newer one look older.
      const keys = behind === "both" || tries > 0 ? all : all.filter(([key]) => key === behind);
      await Promise.all(
        keys.map((key) =>
          client.invalidateQueries(
            { queryKey: [...KNOWLEDGE_KEY, ...key] },
            // One that is on its way may be the right one: a slow server would never get to answer.
            { cancelRefetch: false },
          ),
        ),
      );
      if (!isOver) setTries((count) => count + 1);
    }, pause);
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [client, source, behind, isThere, tries]);
  return {
    isOne: behind === undefined,
    isStuck: behind !== undefined && tries >= APART_PAUSES.length,
    reload: () => {
      setTries(0);
      void client.invalidateQueries({ queryKey: KNOWLEDGE_KEY });
    },
  };
}

export type FileWords = Pick<KnowledgeFile, "title" | "version" | "edition">;

export const wordsOfFile = ({ title, version, edition }: FileWords): FileWords => ({
  ...{ title, version, edition },
});

/** A file by its id, prepared or in use. */
export const fileIn = ({ open, inUse }: KnowledgeFilesResponse, file: string) =>
  [...(open?.files ?? []), ...inUse].find(({ id }) => id === file);

type ChangeFile = ChangeKnowledgeFileRequest & {
  readonly file: string;
  readonly name: string;
  readonly was: FileWords;
  /** The save before, when nobody knows yet whether it came in; with `onLost` of a dialog that stays open. */
  readonly lost?: LostSave<Partial<FileWords>> | undefined;
  readonly onLost?: (lost: LostSave<Partial<FileWords>>) => void;
  readonly onKnown?: (seen: FileWords) => void;
};

export function useKnowledgeFileWrites(source: string) {
  const client = useQueryClient();
  const params = { id: source };
  const onSettled = () => client.invalidateQueries({ queryKey: KNOWLEDGE_KEY });
  const open = useMutation({
    mutationFn: (input: {
      readonly no: SaidNo | undefined;
      readonly body: OpenKnowledgeFilesRequest | undefined;
    }) => {
      const { body } = input;
      return afterNo(
        source,
        input.no,
        body && (() => callApi(ROUTES.openKnowledgeFiles, { params, body })),
      );
    },
    onSettled,
  });
  const change = useMutation({
    mutationFn: ({ file, name: _name, lost, onLost, onKnown, ...body }: ChangeFile) => {
      const put = (was: FileWords) =>
        callApi(ROUTES.changeKnowledgeFile, {
          ...{ params: { id: source, file }, body: { ...body, was } },
        });
      if (onLost === undefined) return put(body.was);
      return saveSeen<Partial<FileWords>, KnowledgeFilesResponse>({
        ...{ seen: body.was, said: wordsOfFile(body), lost, onLost },
        put: (against) => put(against as FileWords),
        onKnown: (known) => onKnown?.(known as FileWords),
        load: async () => {
          const answer = await callApi(ROUTES.knowledgeFiles, { params });
          // Of one that has gone nobody can say what is stored.
          if (fileIn(answer, file) === undefined) throw new Error("The file is gone");
          return answer;
        },
        valuesOf: (answer) => {
          const now = fileIn(answer, file);
          return now ? wordsOfFile(now) : {};
        },
      });
    },
    // Here and not beside `mutate`: that one is dropped when the person goes to another page, and the queue goes on sending.
    onSuccess: (_answer, { name, leftOut }) => {
      if (leftOut) queues.get(source)?.leaveOut(name);
    },
    onSettled,
  });
  return { open, change };
}

export function useDictionaryUpload() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      readonly source: string;
      readonly no: SaidNo | undefined;
      readonly list: Omit<Parameters<typeof sendDictionary>[0], "source"> | undefined;
    }) => {
      const { source, list } = input;
      return afterNo(
        source,
        input.no,
        list && (() => sendDictionary({ source, ...list }).then(() => "sent" as const)),
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: KNOWLEDGE_KEY }),
  });
}

interface RemovePageInput {
  readonly reading: KnowledgeReading;
  readonly page: string;
  /** Runs before anything is loaded again. */
  readonly onRemoved: () => void;
}

/** Loads the tree of a source again: a page in it is gone, and its title may be what had to go. */
export function useFreshTree(source: string, isStale: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (isStale) void client.invalidateQueries({ queryKey: [...KNOWLEDGE_KEY, "level", source] });
  }, [client, source, isStale]);
}

/**
 * Loads the open levels of a prepared state's tree again when more has come in (#860). `settled` names what is there, and is `undefined` while it still grows or is
 * not known: a level may have thousands of pages, so not with each that comes in.
 */
export function useGrownTree(source: string, settled: string | undefined, isGrowing: boolean) {
  const client = useQueryClient();
  /** What the levels on the screen are from; `null`: from the middle of a reading. */
  const shown = useRef<string | null>(undefined);
  useEffect(() => {
    if (isGrowing) shown.current = null;
    if (settled === undefined || settled === shown.current) return;
    const isOld = shown.current !== undefined;
    shown.current = settled;
    if (isOld) void client.invalidateQueries({ queryKey: [...KNOWLEDGE_KEY, "level", source] });
  }, [client, source, settled, isGrowing]);
}

/** Each loads the lists again, also after a refusal: somebody else may have been faster. */
export function useKnowledgeWrites() {
  const client = useQueryClient();
  const onSettled = () => client.invalidateQueries({ queryKey: KNOWLEDGE_KEY });
  /** For what „Zu erledigen“ lists: a source without a system, or one to update or decide on. Busy until its row is gone. */
  const onWaitingSettled = () => Promise.all([onSettled(), refreshWaiting(client)]);
  const save = useMutation({
    /** `whole` is missing while a field is empty: then only a „Nein“ that was clicked goes out. */
    mutationFn: async (
      input:
        | { readonly whole: SaveSource; readonly onStep: Parameters<typeof saveSource>[1] }
        | { readonly whole: undefined; readonly id: string; readonly no: SaidNo },
    ) => {
      if (input.whole === undefined) await sayNo(input.id, input.no);
      else await saveSource(input.whole, input.onStep);
      return input.whole !== undefined;
    },
    onSettled: onWaitingSettled,
  });
  const remove = useMutation({
    mutationFn: (id: string) => callApi(ROUTES.deleteKnowledgeSource, { params: { id } }),
    onSettled: onWaitingSettled,
  });
  const use = useMutation({
    mutationFn: (input: {
      readonly source: string;
      readonly state: KnowledgeStateResponse;
      /** Asked again when the site names another licence. */
      readonly basis?: Pick<KnowledgeAnswers, "basis" | "text"> | undefined;
      /** The one of the source that stood there then. */
      readonly seenBasis?: KnowledgeSeenAnswers["basis"] | undefined;
    }) =>
      callApi(ROUTES.useKnowledgeState, {
        params: { id: input.source },
        body: {
          state: input.state.id,
          changedAt: input.state.changedAt,
          live: input.state.live,
          // Those the question was asked with: the server uses nothing when others would hold by now.
          ...(input.state.answers === null ? {} : { answers: input.state.answers }),
          ...(input.basis === undefined ? {} : { basis: input.basis }),
          ...(input.seenBasis === undefined ? {} : { seenBasis: input.seenBasis }),
        },
      }),
    onSettled: onWaitingSettled,
  });
  const move = useMutation({
    mutationFn: (input: {
      readonly source: string;
      readonly ref: string;
      readonly from: ElementKey;
      readonly element: ElementKey;
    }) =>
      callApi(ROUTES.moveKnowledgeSource, {
        params: { id: input.source },
        body: { ref: input.ref, from: input.from, element: input.element },
      }),
    onSettled: onWaitingSettled,
  });
  const refuse = useMutation({
    mutationFn: (input: { readonly source: string; readonly state: string }) =>
      callApi(ROUTES.refuseKnowledgeState, {
        params: { id: input.source },
        body: { state: input.state },
      }),
    onSettled: onWaitingSettled,
  });
  const removePage = useMutation({
    mutationFn: ({ reading, page }: RemovePageInput) =>
      callApi(ROUTES.removeKnowledgePage, {
        params: { id: reading.source, page },
        query: which(reading),
      }),
    // Here and not beside `mutate`: that one is dropped when the button goes, and the page may be loaded again as gone first.
    onSuccess: (_, { onRemoved }) => onRemoved(),
    onSettled,
  });
  return { save, remove, move, use, refuse, removePage };
}
