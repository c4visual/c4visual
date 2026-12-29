/**
 * „Vorher / Nachher“ on a process page (#233, ADR-0043; the approved design „Prozesslandkarte –
 * Feinschliff“, artboard Prozess): which processes start this one (its predecessors, declared
 * in their departments' `triggers`), this process, and which it starts (its declared
 * follow-ups), then the hand-off hints the data flows suggest („Hinweis · nicht eingetragen“,
 * an info card, never dashed: dashes stay manual transfer's).
 *
 * Who may change the process here (`editPanelAccess` for its department; not on an interview's
 * proposal) gets the guided edits (`HandOffDialog`): „Als Nachfolger eintragen“ (secondary) and
 * „Kein Nachfolger“ on a hint, and an × on a declared follow-up. Read-only roles see no
 * actions; Management sees the names only, without hints.
 */

import { type EditOperation, isArchivedProcess, type ProcessKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { XIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { useAreasOnArrival } from "../../lib/areas-on-arrival";
import { useAudience } from "../../preferences/audience-provider";
import { useFindingFocus } from "../diagnostics/use-finding-focus";
import { editPanelAccess } from "../edit/panel-access";
import { useProposalAuthor } from "../process-edit/proposal-author";
import type { Compiled } from "../views/compiled";
import { dslPath } from "../views/text";
import { HandOffDialog } from "./hand-off-dialog";
import {
  type HandOffHintEntry,
  type HandOffPlace,
  type HandOffProcess,
  mapSearchOf,
  processHandOffView,
} from "./hand-offs";

/** „Order-to-Cash › Auftrag“. */
export function placeText(place: HandOffPlace): string {
  return `${place.streamName} › ${place.stageName}`;
}

interface Pending {
  readonly operation: EditOperation;
  readonly title: string;
  readonly description: string;
}

export function HandOffsSection(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly process: ProcessKey;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const areas = useAreasOnArrival(props.currentRef);
  const proposal = useProposalAuthor(session, props.currentRef);
  const { compiled, currentRef } = props;
  const view = useMemo(
    () => processHandOffView(compiled.model, props.process),
    [compiled.model, props.process],
  );
  const [pending, setPending] = useState<Pending | undefined>(undefined);
  useFindingFocus("successor-", view !== undefined && audience !== "management");
  if (view === undefined) return null;
  const management = audience === "management";
  const modes = proposal.interview
    ? undefined
    : editPanelAccess({
        role: session?.role,
        scope: session?.departments ?? [],
        department: view.process.department,
        ref: currentRef,
        audience,
        ownProposal: proposal.author !== undefined && proposal.author === session?.user.id,
      });
  const own = view.process;
  // A hint compares the processes of one value stream; what is entered holds without one.
  const hasStreams = areas.isOn("valueStreams");
  const hints = management || !hasStreams ? [] : view.hints;
  const nothing =
    view.predecessors.length === 0 && view.followUps.length === 0 && hints.length === 0;
  // An archived process (#272) relates to nothing: the section says why.
  const element = compiled.model.elements[own.key];
  const archived = element !== undefined && isArchivedProcess(compiled.model, element);

  const processLink = (entry: HandOffProcess) => (
    <Link
      to="/r/$ref/process/$id"
      params={{ ref: currentRef, id: dslPath(entry.key) }}
      className="font-semibold text-[14px] text-text leading-5 no-underline hover:underline"
    >
      {entry.name}
    </Link>
  );
  const meta = (entry: HandOffProcess) =>
    management
      ? undefined
      : [
          entry.departmentName,
          entry.place === undefined || !hasStreams ? undefined : placeText(entry.place),
        ]
          .filter((part) => part !== undefined)
          .join(" · ");

  const addFollowUp = (hint: HandOffHintEntry) =>
    setPending({
      operation: { op: "addFollowUp", process: own.key, followUp: hint.key },
      title: t("explore.handOffs.add"),
      description: t("explore.handOffs.dialog.add", { followUp: hint.name, process: own.name }),
    });
  const decline = (hint: HandOffHintEntry) =>
    setPending({
      operation: { op: "declineHandOff", process: own.key, followUp: hint.key },
      title: t("explore.handOffs.decline"),
      description: t("explore.handOffs.dialog.decline", { followUp: hint.name, process: own.name }),
    });
  const remove = (entry: HandOffProcess) =>
    setPending({
      operation: { op: "removeFollowUp", process: own.key, followUp: entry.key },
      title: t("explore.handOffs.remove", { name: entry.name }),
      description: t("explore.handOffs.dialog.remove", { followUp: entry.name, process: own.name }),
    });

  return (
    <section
      aria-labelledby="hand-offs-title"
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
      data-hand-offs=""
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-[min(100%,280px)] flex-1">
          <h2 id="hand-offs-title" className="m-0 font-semibold text-base">
            {t("explore.handOffs.title")}
          </h2>
          <p className="m-0 text-[13px] text-text-3">
            {t(management || !hasStreams ? "explore.handOffs.line" : "explore.handOffs.lineHints")}
          </p>
        </div>
        {hasStreams && view.places.length > 0 && (
          <Button asChild>
            <Link
              to="/r/$ref/process"
              params={{ ref: currentRef }}
              search={mapSearchOf(view.places[0], own.key)}
            >
              {t("explore.handOffs.showOnMap")}
            </Link>
          </Button>
        )}
      </div>
      {nothing ? (
        <p className="m-0 text-[13px] text-text-3">
          {t(archived ? "explore.handOffs.archived" : "explore.handOffs.none")}
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.25fr)] md:gap-x-10">
          <Column heading={t("explore.handOffs.predecessors")} marker="predecessor">
            {view.predecessors.length === 0 ? (
              <Empty>
                {t(hasStreams ? "explore.handOffs.starts" : "explore.handOffs.noPredecessors")}
              </Empty>
            ) : (
              view.predecessors.map((entry) => (
                <Card key={entry.key}>
                  {processLink(entry)}
                  <Meta>{meta(entry)}</Meta>
                  {!management && (
                    <Note>
                      {t("explore.handOffs.declaredBy", { department: entry.departmentName })}
                    </Note>
                  )}
                </Card>
              ))
            )}
          </Column>
          <Column heading={t("explore.handOffs.this")} marker="this">
            <Card emphasis>
              <span className="font-semibold text-[14px] leading-5">{own.name}</span>
              <Meta>{meta(own)}</Meta>
              {!management && view.writes.length > 0 && (
                <Note>{t("explore.handOffs.writes", { data: view.writes.join(", ") })}</Note>
              )}
            </Card>
          </Column>
          <Column heading={t("explore.handOffs.followUps")} marker="followUp">
            {view.followUps.length === 0 && hints.length === 0 && (
              <Empty>
                {t(hasStreams ? "explore.handOffs.ends" : "explore.handOffs.noFollowUps")}
              </Empty>
            )}
            {view.followUps.map((entry) => (
              <Card key={entry.key}>
                <span className="pr-8">{processLink(entry)}</span>
                <Meta>{meta(entry)}</Meta>
                {!management && (
                  <Note>
                    {t("explore.handOffs.declaredBy", { department: own.departmentName })}
                  </Note>
                )}
                {modes !== undefined && (
                  <button
                    type="button"
                    aria-label={t("explore.handOffs.remove", { name: entry.name })}
                    title={t("explore.handOffs.remove", { name: entry.name })}
                    onClick={() => remove(entry)}
                    className="absolute top-1.5 right-1.5 flex size-[30px] cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-track hover:text-text"
                  >
                    <XIcon aria-hidden="true" className="size-4" />
                  </button>
                )}
              </Card>
            ))}
            {hints.map((hint) => (
              <div
                key={hint.key}
                className="relative flex min-w-0 flex-col gap-0.5 rounded-lg border border-info-card-border bg-info-card px-3 py-2.5"
                id={`successor-${hint.key}`}
                tabIndex={-1}
                data-hand-off-hint={hint.key}
              >
                <span className="font-semibold text-[12px] text-info-text uppercase tracking-[0.04em]">
                  {t("explore.handOffs.hint")}
                </span>
                {processLink(hint)}
                <Meta>{meta(hint)}</Meta>
                <p className="m-0 text-[13px] text-text-2">
                  {t("explore.handOffs.hintReason", {
                    data: hint.data.map((data) => data.name).join(", "),
                  })}
                </p>
                {modes !== undefined && (
                  <span className="mt-1.5 flex flex-wrap gap-2">
                    <Button onClick={() => addFollowUp(hint)}>{t("explore.handOffs.add")}</Button>
                    <Button onClick={() => decline(hint)}>{t("explore.handOffs.decline")}</Button>
                  </span>
                )}
              </div>
            ))}
          </Column>
        </div>
      )}
      {pending !== undefined && modes !== undefined && (
        <HandOffDialog
          currentRef={currentRef}
          compiled={compiled}
          operation={pending.operation}
          title={pending.title}
          description={pending.description}
          modes={modes}
          onClose={() => setPending(undefined)}
        />
      )}
    </section>
  );
}

function Column(props: {
  readonly heading: string;
  readonly marker: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2" data-hand-off-column={props.marker}>
      <h3 className="m-0 font-semibold text-[12px] text-text-muted uppercase tracking-[0.04em]">
        {props.heading}
      </h3>
      {props.children}
    </div>
  );
}

function Card(props: { readonly emphasis?: boolean; readonly children: ReactNode }) {
  return (
    <div
      className={
        props.emphasis === true
          ? "relative flex min-w-0 flex-col gap-0.5 rounded-lg border-[1.5px] border-accent-line bg-surface px-3 py-2.5"
          : "relative flex min-w-0 flex-col gap-0.5 rounded-lg border border-border-control bg-surface px-3 py-2.5"
      }
    >
      {props.children}
    </div>
  );
}

function Meta(props: { readonly children: string | undefined }) {
  if (props.children === undefined || props.children === "") return null;
  return <span className="text-[12.5px] text-text-3 leading-[17px]">{props.children}</span>;
}

function Note(props: { readonly children: string }) {
  return <span className="text-[12px] text-text-muted leading-[17px]">{props.children}</span>;
}

function Empty(props: { readonly children: string }) {
  return (
    <p className="m-0 rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-3">
      {props.children}
    </p>
  );
}
