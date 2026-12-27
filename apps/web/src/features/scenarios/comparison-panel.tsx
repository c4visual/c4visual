import {
  type CompareResponse,
  diffChangeCount,
  type RefInfo,
  refKind,
} from "@c4visual/api-contract";
import { READABLE_ZOOM } from "@c4visual/diagram-ui";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuChoiceItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { ApiRequestError, useRefs } from "../../lib/api";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { diagnosticLabels } from "../diagnostics/render";
import { AffectedDocumentsLink } from "../documents/affected-documents-link";
import { changeKeys, ElementChangeList } from "../proposals/element-changes";
import { ProcessChangesPanel } from "../proposals/process-changes-panel";
import { ReviewPanel } from "../proposals/review-panel";
import type { Compiled } from "../views/compiled";
import { dslPath } from "../views/text";
import { CHANGES_PANEL_ID } from "./comparison-chip";
import {
  type Comparison,
  compareChoices,
  FORK_CHOICE,
  snapshotDate,
  snapshotTakenAt,
} from "./scenarios";

/**
 * The side list of a comparison (Scenario design): a 384px panel beside the landscape with
 * the header "Änderungen" and the count, "Vergleichen mit" with its meta line, a divider and
 * the blocks of `element-changes.tsx` (Neu, Entfernt, Geändert, then the field lines). Management
 * and Key-Users read names (the answer's `names` first, then the model shown), Experts keys and
 * field paths in Plex Mono plus the compared commits.
 */
export function ComparisonPanel(props: {
  readonly currentRef: string;
  readonly comparison: Comparison;
  readonly query: UseQueryResult<CompareResponse>;
  /** The model shown (the comparison's head side), for names the answer lacks. */
  readonly compiled: Compiled | undefined;
  /** The picker's choice: `FORK_CHOICE` or the ref to compare with directly. */
  readonly onPick: (choice: string) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { comparison, query } = props;
  const close = t("scenarios.changes.close");
  return (
    <aside
      id={CHANGES_PANEL_ID}
      aria-label={t(
        refKind(props.currentRef) === "scenario"
          ? "scenarios.changes.label"
          : "scenarios.changes.labelCompared",
      )}
      className="box-border w-[384px] max-w-full flex-none self-start rounded-xl border border-border bg-surface"
    >
      <div className="flex items-center gap-2 border-border border-b px-4 py-3">
        <h2 className="font-semibold text-base">{t("scenarios.changes.title")}</h2>
        {query.data !== undefined && (
          <span className="text-[13px] text-text-muted">{query.data.changeCount}</span>
        )}
        <span className="flex-[1_1_0]" />
        <Button
          size="icon"
          className="size-8"
          aria-label={close}
          title={close}
          onClick={props.onClose}
        >
          <XIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        </Button>
      </div>
      <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
        <ComparePicker
          currentRef={props.currentRef}
          comparison={comparison}
          answer={query.data}
          expert={audience === "expert"}
          onPick={props.onPick}
        />
        <AffectedDocumentsLink currentRef={props.currentRef} className="text-accent text-sm" />
        <div className="border-border border-t" />
        {query.data !== undefined ? (
          <>
            {(diffChangeCount(query.data.diff) > 0 || query.data.diagrams.length === 0) && (
              <ElementChangeList
                changes={changeKeys(query.data.diff)}
                diff={query.data.diff}
                steps={query.data.steps}
                labels={diagnosticLabels(props.compiled?.model, audience, query.data)}
                narrow
                groupLabels={{
                  added: t("scenarios.changes.added"),
                  removed: t("scenarios.changes.removed"),
                  changed: t("scenarios.changes.changed"),
                }}
              />
            )}
            {query.data.diagrams.map((entry) => (
              <ComparisonDrawing
                key={entry.process}
                entry={entry}
                answer={query.data}
                compiled={props.compiled}
                currentRef={props.currentRef}
                comparison={comparison}
              />
            ))}
          </>
        ) : (
          <p className="text-[13px] text-text-3">
            {query.isError
              ? comparisonProblem(t, comparison, props.currentRef, query.error)
              : t("scenarios.changes.loading")}
          </p>
        )}
      </div>
    </aside>
  );
}

/** Why a comparison did not load, as the side list and the landscape say it. */
export function comparisonProblem(
  t: TFunction,
  comparison: Comparison,
  head: string,
  error: unknown,
): string {
  if (error instanceof ApiRequestError && error.code === "unrelated_histories") {
    return t("scenarios.changes.unrelated", { base: comparison.base, head: refDisplayName(head) });
  }
  if (error instanceof ApiRequestError && error.code === "ref_not_found") {
    const details = error.details as { readonly ref?: unknown } | undefined;
    const ref = typeof details?.ref === "string" ? details.ref : comparison.base;
    return t("scenarios.changes.notFound", { ref: refDisplayName(ref) });
  }
  return t("scenarios.changes.failed");
}

/** What the meta line says of a comparison. */
type ComparedCommits = Pick<CompareResponse, "from" | "fromCommittedAt"> & {
  readonly head: Pick<CompareResponse["head"], "commit">;
};

/** A group label of the picker's list (MAIN, SNAPSHOTS, SZENARIEN): the ref switcher's look. */
function ChoiceGroup(props: { readonly first: boolean; readonly children: ReactNode }) {
  return (
    <DropdownMenuLabel
      className={cn(
        "px-2.5 pb-1 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]",
        props.first ? "pt-2" : "pt-3",
      )}
    >
      {props.children}
    </DropdownMenuLabel>
  );
}

/**
 * "Vergleichen mit" (Scenario design): a select-like 40px button over a 12px meta line; its
 * list has MAIN ("main · Abzweig (Standard)" on a scenario, "main · aktueller Stand"), SNAPSHOTS
 * (with date) and SZENARIEN. The default compares from the branch point; any other entry compares
 * both refs directly. The meta line: "Gezählt ab dem Abzweig von main am …" or "Direkter
 * Vergleich: <base> → <ref>"; Experts read the compared commits instead.
 */
export function ComparePicker(props: {
  readonly currentRef: string;
  /** `undefined`: nothing is chosen yet. */
  readonly comparison: Comparison | undefined;
  readonly answer: ComparedCommits | undefined;
  readonly expert: boolean;
  readonly onPick: (choice: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const refs = useRefs();
  const id = useId();
  const { comparison } = props;
  const value =
    comparison === undefined ? "" : comparison.mode === "fork" ? FORK_CHOICE : comparison.base;
  const choices = compareChoices(props.currentRef, refs.data?.refs ?? []);
  const mainLabel = (choice: string) =>
    t(choice === FORK_CHOICE ? "scenarios.changes.fork" : "scenarios.changes.main");
  const shown =
    value === ""
      ? "–"
      : value === FORK_CHOICE || value === "main"
        ? mainLabel(value)
        : refDisplayName(value);
  const groups: { readonly key: string; readonly label: string; readonly items: ReactNode[] }[] = [
    {
      key: "main",
      label: t("scenarios.changes.groupMain"),
      items: choices.main.map((choice) => (
        <DropdownMenuChoiceItem key={choice} value={choice}>
          <span className="flex-1">{mainLabel(choice)}</span>
        </DropdownMenuChoiceItem>
      )),
    },
    {
      key: "snapshot",
      label: t("scenarios.switcher.groups.snapshot"),
      items: choices.snapshots.map((info: RefInfo) => (
        <DropdownMenuChoiceItem key={info.name} value={info.name}>
          <span className="min-w-0 flex-1 truncate">{info.name}</span>
          <span className="text-text-muted text-xs">
            {snapshotDate(snapshotTakenAt(info), i18n.language)}
          </span>
        </DropdownMenuChoiceItem>
      )),
    },
    {
      key: "scenario",
      label: t("scenarios.switcher.groups.scenario"),
      items: choices.scenarios.map((info: RefInfo) => (
        <DropdownMenuChoiceItem key={info.name} value={info.name}>
          <span className="min-w-0 flex-1 truncate">{info.name}</span>
        </DropdownMenuChoiceItem>
      )),
    },
  ].filter((group) => group.items.length > 0);
  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="font-medium text-[13px] leading-[19px]">
        {t("scenarios.changes.compareWith")}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-labelledby={`${id}-label ${id}-value`}
            className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border-input bg-surface px-2.5 text-left text-sm text-text"
          >
            <span id={`${id}-value`} className="min-w-0 flex-1 truncate">
              {shown}
            </span>
            <ChevronDownIcon aria-hidden="true" className="size-4 text-text-muted" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
          <DropdownMenuRadioGroup value={value} onValueChange={props.onPick}>
            {groups.map((group, index) => (
              <div key={group.key}>
                <ChoiceGroup first={index === 0}>{group.label}</ChoiceGroup>
                {group.items}
              </div>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {props.answer !== undefined && comparison !== undefined && (
        <p className="text-text-muted text-xs leading-[18px]">
          <CompareMeta
            currentRef={props.currentRef}
            comparison={comparison}
            answer={props.answer}
            expert={props.expert}
            language={i18n.language}
          />
        </p>
      )}
    </div>
  );
}

function CompareMeta(props: {
  readonly currentRef: string;
  readonly comparison: Comparison;
  readonly answer: ComparedCommits;
  readonly expert: boolean;
  readonly language: string;
}) {
  const { t } = useTranslation();
  const { comparison, answer } = props;
  const head = refDisplayName(props.currentRef);
  const base = refDisplayName(comparison.base);
  if (props.expert) {
    return (
      <Trans
        i18nKey={
          comparison.mode === "fork"
            ? "scenarios.changes.commitsFork"
            : "scenarios.changes.commitsDirect"
        }
        values={{
          base,
          head,
          from: shortCommit(answer.from),
          commit: shortCommit(answer.head.commit),
        }}
        components={{ mono: <span className="font-mono" /> }}
      />
    );
  }
  if (comparison.mode === "fork") {
    const date = new Intl.DateTimeFormat(props.language === "en" ? "en-GB" : "de-DE", {
      dateStyle: "long",
    }).format(new Date(answer.fromCommittedAt));
    return <>{t("scenarios.changes.countedFrom", { date })}</>;
  }
  return <>{t("scenarios.changes.direct", { base, head })}</>;
}

/** The approved process-review surface, tied to the comparison's immutable head. */
function ComparisonDrawing(props: {
  readonly entry: CompareResponse["diagrams"][number];
  readonly answer: CompareResponse;
  readonly compiled: Compiled | undefined;
  readonly currentRef: string;
  readonly comparison: Comparison;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { entry, answer, compiled } = props;
  const labels = diagnosticLabels(compiled?.model, audience, answer);
  const name = labels.element(entry.process);
  const title = t("proposals.review.process.titleNamed", { name });
  let panel: ReactNode;
  if (entry.comparison === "unavailable") {
    panel = (
      <ReviewPanel title={title}>
        <p role="alert" className="px-4 py-6 text-sm text-text-3">
          {t("scenarios.changes.diagramUnavailable")}
        </p>
      </ReviewPanel>
    );
  } else if (compiled?.commit !== answer.head.commit) {
    panel = (
      <ReviewPanel title={title}>
        <p role="status" className="px-4 py-6 text-sm text-text-3">
          {t("proposals.review.process.loading")}
        </p>
      </ReviewPanel>
    );
  } else {
    const changed = answer.diff.changed.find((change) => change.key === entry.process);
    panel = (
      <ProcessChangesPanel
        entry={{ ...entry, ...(changed === undefined ? {} : { changed }) }}
        compiled={compiled}
        review={answer}
        target={refDisplayName(props.comparison.base)}
        hint={t("scenarios.changes.diagramHint", { target: refDisplayName(props.comparison.base) })}
        diagramLabel={t("scenarios.changes.diagramLabel", { name })}
        minFitZoom={READABLE_ZOOM}
        named
        controls
      />
    );
  }
  return (
    <div className="flex flex-col gap-2" data-process-change={entry.process}>
      {panel}
      <Link
        to="/r/$ref/process/$id"
        params={{ ref: props.currentRef, id: dslPath(entry.process) }}
        search={{ compare: props.comparison.mode === "direct" ? props.comparison.base : undefined }}
        className="text-accent text-sm hover:underline"
      >
        {t("scenarios.changes.openProcess", { name })}
      </Link>
    </div>
  );
}
