/** Reading a site again, on the card of its source (#663): by a click or by a schedule, and why a finished update waits for a decision. */
import {
  KNOWLEDGE_RHYTHMS,
  type KnowledgeSeenAnswers,
  type KnowledgeSource,
  type KnowledgeUpdates,
  ROUTES,
  type SiteLicence,
} from "@c4visual/api-contract";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChangedNote, Changes, usePause } from "../../components/changed-note";
import {
  DialogAnswer,
  DialogNote,
  LONG_DIALOG,
  LONG_DIALOG_BODY,
} from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi } from "../../lib/api";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { fieldClass, LABEL } from "../edit/fields";
import { refreshWaiting } from "../waiting/queries";
import { basisOf, isSameBasis } from "./as-seen";
import { KNOWLEDGE_KEY, type KnowledgeAnswers } from "./knowledge-data";
import { NamedPages } from "./named-pages";
import { BasisQuestion, givenAnswers, type TypedAnswers } from "./questions";
import { siteQuery } from "./site-data";
import { problemOf } from "./site-dialog";

export const updatesQuery = (source: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "updates", source],
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeUpdates, { params: { id: source }, signal }),
  });

type Every = KnowledgeUpdates["every"];

function useUpdateWrites(source: string) {
  const client = useQueryClient();
  const params = { id: source };
  const onSettled = () =>
    Promise.all([client.invalidateQueries({ queryKey: KNOWLEDGE_KEY }), refreshWaiting(client)]);
  const start = useMutation({
    mutationFn: (all: boolean) => callApi(ROUTES.startKnowledgeUpdate, { params, body: { all } }),
    onSettled,
  });
  const schedule = useMutation({
    mutationFn: (every: Every) =>
      callApi(ROUTES.scheduleKnowledgeUpdates, { params, body: { every } }),
    onSettled,
  });
  return { start, schedule };
}

/** „Jetzt aktualisieren“ and the schedule, for a source whose pages in use were read from a site. */
export function SiteUpdates(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
}) {
  const { currentRef, source } = props;
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { data } = useQuery(updatesQuery(source.id));
  const site = useQuery(siteQuery(source.id));
  const { start, schedule } = useUpdateWrites(source.id);
  if (data === undefined || !data.canUpdate) return null;
  const { every, dueAt, waitsFor, haltedSince, picturesGone } = data;
  const isOpen = source.details?.maintenance?.open != null;
  const canStart = !isOpen && site.data?.container === true;
  const busy = start.isPending || schedule.isPending;
  const error = start.error ?? schedule.error;
  const begin = (all: boolean) => {
    schedule.reset();
    start.mutate(all);
  };
  return (
    <div className="mt-2 text-[13px]" data-knowledge-updates="">
      <div className="flex flex-wrap items-end gap-2">
        {canStart && (
          <Button
            className="min-h-9"
            disabled={busy}
            aria-label={t("knowledge.updates.nowNamed", { name: source.name })}
            onClick={() => begin(false)}
          >
            {t("knowledge.updates.now")}
          </Button>
        )}
        {canStart && data.byRevision && (
          <Button
            className="min-h-9"
            disabled={busy}
            aria-label={t("knowledge.updates.allNamed", { name: source.name })}
            onClick={() => begin(true)}
          >
            {t("knowledge.updates.all")}
          </Button>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`${id}-every`} className={LABEL}>
            {t("knowledge.updates.every")}
          </label>
          <select
            id={`${id}-every`}
            value={every ?? ""}
            disabled={busy}
            aria-describedby={`${id}-next`}
            onChange={(event) => {
              start.reset();
              schedule.mutate((event.currentTarget.value || null) as Every);
            }}
            className={fieldClass(undefined, "min-h-9 w-auto px-2")}
          >
            <option value="">{t("knowledge.updates.never")}</option>
            {KNOWLEDGE_RHYTHMS.map((one) => (
              <option key={one} value={one}>
                {t(`knowledge.updates.${one}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p id={`${id}-next`} className="m-0 mt-1.5 text-text-2">
        {haltedSince !== null &&
          `${t("knowledge.updates.halted", { date: formatDate(locale, haltedSince) })} `}
        {dueAt !== null &&
          (waitsFor === null
            ? t("knowledge.updates.next", { date: formatDate(locale, dueAt) })
            : `${t("knowledge.updates.due", { date: formatDate(locale, dueAt) })} ${t(`knowledge.updates.waits.${waitsFor}`)}`)}{" "}
        {t("knowledge.updates.byItself")}
      </p>
      {picturesGone !== null && (
        <NamedPages
          currentRef={currentRef}
          source={source.id}
          text="knowledge.updates.picturesGone"
          count={picturesGone.picturesGone}
          pages={picturesGone.picturesGoneFrom}
          more={picturesGone.picturesGone - picturesGone.picturesGoneFrom.length}
        />
      )}
      {error !== null && (
        <DialogNote role="alert" className="mt-2">
          {error instanceof ApiRequestError && error.code === "conflict"
            ? t("knowledge.updates.noMore")
            : t(problemOf(error))}
        </DialogNote>
      )}
    </div>
  );
}

/** Why an update did not go live by itself, and of a reading that a person began, that the site names another licence. */
export function HeldUpdate({ held }: { readonly held: KnowledgeUpdates["held"] | undefined }) {
  const { t } = useTranslation();
  if (held == null || held.for.length === 0) return null;
  const said = (licence: SiteLicence | null) =>
    [licence?.name, licence?.address].filter(Boolean).join(", ") ||
    t("knowledge.updates.noLicence");
  const reasons = held.for.map((why) => ({
    why,
    text: t(`knowledge.updates.hold.${why}`, {
      before: said(held.licenceBefore),
      now: said(held.licenceNow),
    }),
  }));
  // Nobody has expected it to be used by itself.
  if (!held.isUpdate)
    return (
      <>
        {reasons.map(({ why, text }) => (
          <p key={why} className="m-0 mt-1 break-words">
            {text}
          </p>
        ))}
      </>
    );
  return (
    <div>
      <p className="m-0 mt-1">{t("knowledge.updates.held")}</p>
      <ul className="m-0 mt-1 list-disc break-words pl-5">
        {reasons.map(({ why, text }) => (
          <li key={why}>{text}</li>
        ))}
      </ul>
    </div>
  );
}

const NOTHING_YET: TypedAnswers = { basis: "", text: "", ai: false };

/** „Neuen Stand verwenden“ when the site names another licence: the basis is asked again, and nothing is suggested. */
export function UseWithBasis(props: {
  readonly source: KnowledgeSource;
  readonly busy: boolean;
  /** It was refused: somebody has given another basis since. */
  readonly isAskedAgain: boolean;
  /** Why it did not work otherwise. What was typed stays. */
  readonly problem: string | undefined;
  readonly children: ReactNode;
  readonly onUse: (
    basis: Pick<KnowledgeAnswers, "basis" | "text">,
    seen: KnowledgeSeenAnswers["basis"],
  ) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const [answers, setAnswers] = useState(NOTHING_YET);
  const [tried, setTried] = useState(false);
  const { source, busy, isAskedAgain, onClose } = props;
  /** The basis that stood on the card when this was opened or last confirmed: what is typed here replaces it, and none that somebody else has given since (#1018). */
  const now = basisOf(source);
  const [seen, setSeen] = useState(now);
  const isOther = !isSameBasis(seen, now);
  const isPaused = usePause((isOther || isAskedAgain) && JSON.stringify(now));
  const said = (basis: typeof now) =>
    basis === null
      ? t("knowledge.unanswered")
      : `${t(`knowledge.basis.${basis.basis}`)} (${basis.text})`;
  const confirm = () => {
    setTried(true);
    const given = givenAnswers("wiki", answers);
    if (given === undefined) return;
    setSeen(now);
    props.onUse({ basis: given.basis, text: given.text }, now);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={cn(LONG_DIALOG, "w-[560px]")}>
        <div className={cn(LONG_DIALOG_BODY, "flex flex-col gap-3 px-[18px] py-4")}>
          <DialogTitle>{t("knowledge.state.use")}</DialogTitle>
          <DialogDescription>
            {t("knowledge.state.useText", { name: source.name })}
          </DialogDescription>
          <DialogNote>{props.children}</DialogNote>
          <BasisQuestion
            of="wiki"
            answers={answers}
            tried={tried}
            busy={busy}
            onChange={setAnswers}
          />
        </div>
        {(isOther || isAskedAgain) && !busy && (
          <ChangedNote title={t("knowledge.since.notUsed")} refusal={isAskedAgain}>
            <Changes
              all={
                isOther
                  ? [{ what: t("knowledge.field.basis"), before: said(seen), now: said(now) }]
                  : []
              }
            >
              {!isOther && `${t("knowledge.since.back")} `}
              {t("knowledge.since.replaces")}
            </Changes>
          </ChangedNote>
        )}
        {props.problem !== undefined && (
          <DialogAnswer>
            <DialogNote role="alert">{props.problem}</DialogNote>
          </DialogAnswer>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={onClose} disabled={busy}>
            {t("knowledge.cancel")}
          </Button>
          <Button variant="primary" onClick={confirm} disabled={busy || isPaused}>
            {t("knowledge.state.use")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
