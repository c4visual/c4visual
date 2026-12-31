/**
 * Whether a text still stands for its step as it is now (ADR-0049 §7, #571): the mark „Schritt seit der Freigabe
 * geändert“ with each change in plain words, since when, and the click „Gilt weiterhin“. The server decides all of it; a
 * mark is no finding and blocks nothing. Lists ask for all states of a version at once and never wait for them.
 */

import {
  ConfirmDocumentParams,
  type DocumentChangeOriginsResponse,
  type DocumentStatesResponse,
  type DocumentTextResponse,
  ROUTES,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import type { CompanyModel, ModelDocument } from "@c4visual/model";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { HistoryIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi, isOutcomeUnknown } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { formatDate } from "../account/api-tokens";
import { portfolioWord } from "../portfolio/portfolio";
import { type Translate, usePlainT } from "../views/text";
import { refreshWaiting } from "../waiting/queries";
import { documentChangeOriginsQuery, documentStatesQuery, isStandingQuery } from "./queries";
import { seesStanding } from "./seen-standing";

type Answer = Pick<DocumentTextResponse, "approval" | "standing">;
type Change = DocumentTextResponse["standing"]["changes"][number];
type Part = Change["parts"][number];
type Fact = Part["facts"][number];
type State = DocumentStatesResponse["documents"][number];

/** „Schritt seit der Freigabe geändert“, or its three siblings: a document of the catalog is about systems. */
function markText(
  t: Translate,
  document: Pick<ModelDocument, "department">,
  state: "approved" | "taken-over",
): string {
  const about = document.department === undefined ? "system" : "step";
  return t(`documents.standing.${about}.${state === "approved" ? "approved" : "takenOver"}`);
}

export interface ChangeLine {
  /** As {@link originOf} finds it. */
  readonly id: string;
  /** The step or the system it is about. */
  readonly about: string;
  readonly text: string;
}

const idOf = (target: string, step?: string, part?: string, fact?: string) =>
  JSON.stringify([target, step ?? null, part ?? null, fact ?? null]);

/** Each change as one line: „Bestellen“ and „System: vorher ERP, jetzt Neues ERP“. */
export function changeLines(
  t: Translate,
  model: Pick<CompanyModel, "propertyScales">,
  changes: readonly Change[],
): ChangeLine[] {
  const value = (fact: Fact["fact"], { name }: Fact["before"][number]) =>
    fact === "lifecycle" && name !== undefined
      ? portfolioWord(t, model, "lifecycle", name)
      : (name ?? "");
  const all = (fact: Fact["fact"], list: Fact["before"]) =>
    fact === "manual"
      ? t(list.length === 0 ? "documents.standing.no" : "documents.standing.yes")
      : list.length === 0
        ? t("documents.standing.nothing")
        : list.map((one) => value(fact, one)).join(", ");
  return changes.flatMap(({ target, step, gone, parts }) =>
    parts.flatMap((part): ChangeLine[] => {
      if (part.state !== "changed") {
        const text = gone
          ? part.step === undefined
            ? "goneElement"
            : "goneProcess"
          : part.state === "gone"
            ? "goneStep"
            : "newStep";
        return [
          {
            id: idOf(target, step, part.step),
            about: part.name,
            text: t(`documents.standing.${text}`),
          },
        ];
      }
      return part.facts.map(({ fact, before, after }) => ({
        id: idOf(target, step, part.step, fact),
        about: part.name,
        text: t("documents.standing.change", {
          fact: t(`documents.standing.fact.${fact}`),
          before: all(fact, before),
          after: all(fact, after),
        }),
      }));
    }),
  );
}

/** What the printed sheet says about the standing: who confirmed last, the mark (`strong`), and each change. */
export function useStandingSheet(
  document: ModelDocument,
  model: CompanyModel,
  answer: Answer | undefined,
): readonly { readonly text: string; readonly strong?: true }[] {
  const t = usePlainT();
  const { locale } = useLocale();
  if (answer === undefined || answer.approval === null) return [];
  const { changes, confirmation } = answer.standing;
  return [
    ...(confirmation === null ? [] : [{ text: confirmedText(t, confirmation, locale) }]),
    ...(changes.length === 0
      ? []
      : [{ text: markText(t, document, answer.approval.state), strong: true as const }]),
    ...changeLines(t, model, changes).map(({ about, text }) => ({ text: `${about} – ${text}` })),
  ];
}

function confirmedText(
  t: Translate,
  { person, at }: NonNullable<Answer["standing"]["confirmation"]>,
  locale: Locale,
): string {
  const date = formatDate(locale, at);
  return person === null
    ? t("documents.standing.confirmedUnnamed", { date })
    : t("documents.standing.confirmed", { person, date });
}

/**
 * What stands below the line on the approval: who confirmed last, the mark with its changes, and the click for whoever may
 * give it. `page`: on the document's own page, which also says since when and offers the click.
 */
export function StandingNote(props: {
  readonly currentRef: string;
  readonly document: ModelDocument;
  readonly model: Pick<CompanyModel, "propertyScales">;
  readonly answer: Answer;
  readonly page?: boolean;
  /** Whether the answer is no longer being asked for. */
  readonly settled?: boolean;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const { currentRef, document, page = false } = props;
  const { approval, standing } = props.answer;
  const { changes, confirmation, confirm } = standing;
  const marked = changes.length > 0;
  const origins = useQuery({
    ...documentChangeOriginsQuery(currentRef, document.key),
    enabled: page && marked,
  });
  const lines = useMemo(() => changeLines(pt, props.model, changes), [pt, props.model, changes]);
  const box = useRef<HTMLDivElement>(null);
  const click = useConfirmation(currentRef, document, () => box.current?.focus());
  const queryClient = useQueryClient();
  // The page loads itself again, also with another text under the eyes of whoever reads it. „Gilt weiterhin“ is for the one they
  // have seen: what the page showed first, also from the answer of an earlier visit, or what they say they have read since (#1046).
  const { settled = true } = props;
  const [seen, setSeen] = useState(confirm);
  /** Once the page knows that its text is the one of now. */
  const [isSettled, setIsSettled] = useState(settled);
  if (settled && !isSettled) setIsSettled(true);
  const isOther = confirm !== null && confirm !== seen;
  /** The one the page has said to be another, and whether it was not the first. */
  const [told, setTold] = useState<{ confirm: string; again: boolean }>();
  if (isOther && told?.confirm !== confirm) setTold({ confirm, again: told !== undefined });
  const hasSeen = page && confirm !== null && !isOther;
  useEffect(() => {
    if (hasSeen) seesStanding(queryClient, currentRef, document.key, confirm);
  }, [hasSeen, queryClient, currentRef, document.key, confirm]);
  const read = () => {
    setSeen(confirm);
    setTold(undefined);
    click.reset();
    box.current?.focus();
  };
  if (approval === null) return null;
  const since = {
    at: (confirmation ?? approval).at,
    text:
      confirmation !== null
        ? ("documents.standing.sinceConfirmation" as const)
        : approval.state === "approved"
          ? ("documents.standing.sinceApproval" as const)
          : ("documents.standing.sinceTakenOver" as const),
  };
  const offered = page && confirm !== null && showsEditEntries(audience);
  return (
    <div
      ref={box}
      tabIndex={-1}
      className="space-y-2 text-[13px] outline-none"
      data-document-standing={marked ? "changed" : "holds"}
    >
      {confirmation !== null && (
        <p data-confirmation="">{confirmedText(pt, confirmation, locale)}</p>
      )}
      {standing.noKeyUser && approval.state === "taken-over" && (
        <p className="text-text-muted">{t("documents.standing.noKeyUser")}</p>
      )}
      {page && !standing.comparable && (
        <p className="text-text-muted">{t("documents.standing.nothingToCompare")}</p>
      )}
      {/* There from the start, or its text is not read out; before the button it speaks of. */}
      {page && (
        <p
          role="status"
          data-standing-newer=""
          className={cn("font-semibold text-warning-text", !(offered && isOther) && "sr-only")}
        >
          {offered &&
            isOther &&
            t(told?.again ? "documents.standing.newerAgain" : "documents.standing.newer")}
        </p>
      )}
      {marked && (
        <div className="flex flex-col items-start gap-2.5 rounded-md border border-warning-card-border bg-warning-card px-3.5 py-3">
          <p className="flex items-start gap-1.5 font-semibold text-sm text-warning-text">
            <HistoryIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {markText(pt, document, approval.state)}
          </p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {lines.map(({ id, about, text }) => (
              <li key={id} className="break-words">
                <span className="font-semibold">{about}</span>
                {" – "}
                {text}
                {page && origins.data !== undefined && (
                  <Since
                    origin={originOf(origins.data, id)}
                    otherwise={since}
                    currentRef={currentRef}
                    document={document}
                  />
                )}
              </li>
            ))}
          </ul>
          {offered && !isOther && (
            <p className="text-text-2">
              {t(
                document.department === undefined
                  ? "documents.standing.checkSystem"
                  : "documents.standing.checkStep",
              )}
            </p>
          )}
          {offered && (
            <ConfirmButton
              click={click}
              confirm={confirm}
              isLoading={!isSettled}
              read={isOther ? read : undefined}
            />
          )}
        </div>
      )}
      {!marked && offered && (
        <div className="space-y-2">
          {!isOther && <p className="text-text-2">{t("documents.standing.checkText")}</p>}
          <ConfirmButton
            click={click}
            confirm={confirm}
            isLoading={!isSettled}
            read={isOther ? read : undefined}
          />
        </div>
      )}
      {/* Said also once the button is gone, since the text may not be confirmable any more. */}
      <p role="status" className={cn("text-error-text", (!click.isError || isOther) && "sr-only")}>
        {isOther
          ? ""
          : click.isError
            ? t(
                isOutcomeUnknown(click.error)
                  ? "shell.unknown.page"
                  : isOutdated(click.error)
                    ? "documents.standing.outdated"
                    : "documents.standing.failed",
              )
            : click.isSuccess
              ? t("documents.standing.done")
              : ""}
      </p>
    </div>
  );
}

const isOutdated = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "conflict";

function originOf({ origins }: DocumentChangeOriginsResponse, id: string) {
  return (
    origins.find((one) => idOf(one.target, one.step, one.part, one.fact) === id)?.origin ?? null
  );
}

/** „seit 12.03.2027 · Vorschlag 12“ or a link to the version that brought the change, or since the approval when nobody can say more. */
function Since(props: {
  readonly origin: DocumentChangeOriginsResponse["origins"][number]["origin"];
  /** What is told when nobody can say more. */
  readonly otherwise: {
    readonly at: string;
    readonly text: `documents.standing.since${"Approval" | "Confirmation" | "TakenOver"}`;
  };
  readonly currentRef: string;
  readonly document: ModelDocument;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const { origin, otherwise } = props;
  const date = formatDate(locale, origin?.at ?? otherwise.at);
  return (
    <span className="text-text-muted" data-since={origin?.commit ?? ""}>
      {" · "}
      {t(origin === null ? otherwise.text : "documents.standing.since", {
        date,
      })}
      {origin !== null && (
        <>
          {" · "}
          {origin.proposal === null ? (
            <Link
              to="/r/$ref/e/documents/$key"
              params={{ ref: origin.commit, key: props.document.key }}
              search={{ scenario: undefined }}
            >
              {/* An id is for Experts only. */}
              {audience === "expert"
                ? t("documents.standing.commit", { id: shortCommit(origin.commit) })
                : t("documents.standing.version")}
            </Link>
          ) : (
            <Link
              to="/r/$ref/review/proposals/$number"
              params={{ ref: props.currentRef, number: String(origin.proposal) }}
            >
              {t("documents.standing.proposal", { number: origin.proposal })}
            </Link>
          )}
        </>
      )}
    </span>
  );
}

type Click = ReturnType<typeof useConfirmation>;

/** After „Gilt weiterhin“: how the texts stand is asked anew in every version, and so is what waits (#573). */
export function refreshStandings(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    refreshWaiting(queryClient),
    queryClient.invalidateQueries({ predicate: isStandingQuery }),
  ]);
}

/** The click: it sends what this page was given, so a change nobody saw here is never confirmed. */
function useConfirmation(currentRef: string, document: ModelDocument, done: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (confirm: string) =>
      callApi(ROUTES.confirmDocument, {
        params: ConfirmDocumentParams.parse({ ref: currentRef, key: document.key }),
        body: { confirm },
      }),
    // Also after a refusal: the page then shows what is there now. A proposal for this branch reads it as well.
    onSettled: () => refreshStandings(queryClient),
    // The button goes away with the answer.
    onSuccess: done,
  });
}

function ConfirmButton(props: {
  readonly click: Click;
  readonly confirm: string;
  /** The page still asks whether its text is the one of now. */
  readonly isLoading: boolean;
  /** Another text than the one that was seen: that it has been read comes first. */
  readonly read: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const { click, confirm, read } = props;
  if (read !== undefined) {
    return (
      <Button type="button" onClick={read}>
        {t("documents.standing.read")}
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="primary"
      disabled={click.isPending || props.isLoading}
      // The second half of a double click on „read“ lands here.
      onClick={(event) => event.detail < 2 && click.mutate(confirm)}
    >
      {t("documents.standing.confirm")}
    </Button>
  );
}

/**
 * How every text of a version stands, by its document's key; `undefined` until it is known. `any`: whether a document
 * shown has a text of its own at all, since nobody is asked for links.
 */
export function useDocumentStates(
  currentRef: string,
  any: boolean,
): {
  readonly states: ReadonlyMap<string, State> | undefined;
  readonly pending: boolean;
  readonly failed: boolean;
} {
  const { data, isPending, isError } = useQuery({
    ...documentStatesQuery(currentRef),
    enabled: any,
  });
  const states = useMemo(
    () =>
      data === undefined
        ? undefined
        : new Map(data.documents.map((state) => [state.document as string, state])),
    [data],
  );
  return { states, pending: any && isPending, failed: isError && data === undefined };
}

/** Above a list with texts whose history is still looked up (#823): what it says of them, and what a filter finds, is not all yet. */
export function UnsureNote({ count }: { readonly count: number }) {
  const { t } = useTranslation();
  // The place is there from the start: a screen reader tells only what changes in it. Not a second `status`: that of the page says how much was found.
  return (
    <div aria-live="polite" className={count === 0 ? "sr-only" : undefined}>
      {count > 0 && (
        <p className="m-0 text-[13px] text-text-2" data-unsure={count}>
          {t("documents.standing.unsure.note", { count })}
        </p>
      )}
    </div>
  );
}

/** The mark of a document in a list, a search result or the palette; nothing for a text that still stands. */
export function StandingMark(props: {
  readonly document: ModelDocument;
  readonly states: ReadonlyMap<string, State> | undefined;
  readonly className?: string;
}) {
  const t = usePlainT();
  const state = props.states?.get(props.document.key);
  if (state?.unsure === true)
    return (
      <span className={cn("text-[13px] text-text-muted", props.className)} data-standing-unsure="">
        {t("documents.standing.unsure.mark")}
      </span>
    );
  if (state?.changed !== true || state.state === "proposed") return null;
  return (
    <span
      data-standing-mark=""
      className={cn("flex items-start gap-1 text-[13px] text-warning-text", props.className)}
    >
      <HistoryIcon aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{markText(t, props.document, state.state)}</span>
    </span>
  );
}
