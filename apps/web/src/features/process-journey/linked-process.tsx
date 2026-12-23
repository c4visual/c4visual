/**
 * The process that describes a step (`calls`, ADR-0048, #489): the chip in the step list and the
 * card in the step details. The card names the process, its department, its status, the systems it
 * touches and the data it reads and writes, and says that none of it is checked against the step.
 * Management sees the name only, as in „Vorher / Nachher“.
 */
import type { ViewCalledProcess, ViewElementRefs } from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { WorkflowIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAudience } from "../../preferences/audience-provider";
import { dslPath } from "../views/text";
import { Chip, Label } from "../views/ui/panel";
import { linkedProcessName, refLabel } from "./journey-data";
import { ReviewStatusTag } from "./process-list-page";

/** In a step's button, so no link: an icon and the name, read as „beschrieben im Prozess …“. */
export function LinkedProcessChip(props: { readonly name: string }) {
  const { t } = useTranslation();
  return (
    <span
      className="inline-flex min-w-0 max-w-[45%] items-center gap-1 rounded border border-border-control px-1.5 text-text-2 text-xs"
      data-step-linked-process=""
    >
      <WorkflowIcon aria-hidden="true" className="size-3 shrink-0" />
      <span aria-hidden="true" className="truncate">
        {props.name}
      </span>
      <span className="sr-only">{t("bpmn.linkedProcess", { name: props.name })}</span>
    </span>
  );
}

export function LinkedProcessCard(props: {
  readonly called: ViewCalledProcess;
  readonly refs: ViewElementRefs;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { called, refs } = props;
  const technical = audience === "expert";
  const list = (keys: readonly string[]) =>
    keys.length === 0 ? "–" : keys.map((key) => refLabel(refs, key, technical)).join(", ");
  const rows: [string, ReactNode][] =
    audience === "management"
      ? []
      : [
          [t("explore.journey.linked.department"), refLabel(refs, called.department, false)],
          [
            t("explore.journey.linked.status"),
            <span key="status" className="flex flex-wrap items-center gap-2">
              {called.archived && (
                <Chip className="py-0.5">{t("explore.processes.archived.chip")}</Chip>
              )}
              <ReviewStatusTag status={called.reviewStatus} />
            </span>,
          ],
          [t("explore.journey.linked.systems"), list(called.systems)],
          [t("explore.journey.step.reads"), list(called.reads)],
          [t("explore.journey.step.writes"), list(called.writes)],
        ];
  return (
    <div
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border-control bg-surface px-3 py-2.5"
      data-linked-process={called.process}
    >
      <Label>{t("explore.journey.linked.title")}</Label>
      <span className="flex min-w-0 items-start gap-2 text-[14px] leading-5">
        <WorkflowIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-text-muted" />
        <span className="min-w-0 break-words">
          <Link
            to="/r/$ref/process/$id"
            params={{ ref: props.currentRef, id: dslPath(called.process) }}
            className="font-semibold text-accent no-underline hover:text-accent-hover hover:underline"
          >
            {linkedProcessName(refs, called.process)}
          </Link>
          {technical && (
            <span className="ml-2 font-mono text-text-muted text-xs">{called.process}</span>
          )}
        </span>
      </span>
      {rows.length > 0 && (
        <>
          <dl className="m-0 grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
            {rows.map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="text-text-muted">{name}</dt>
                <dd className="m-0 break-words">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="m-0 text-text-3 text-xs leading-[17px]" data-not-checked="">
            {t("explore.journey.linked.notChecked")}
          </p>
        </>
      )}
    </div>
  );
}
