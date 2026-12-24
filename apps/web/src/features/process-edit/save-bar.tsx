/** The process editor's save bar: what is unsaved, what the live check says, and the two buttons. */

import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Chip } from "../views/ui/panel";
import type { LiveFindings } from "./live-findings";
import type { UnsavedCounts } from "./save";

/** The save bar's chips: one per kind of change, with its count. */
const CHANGE_CHIPS = [
  ["processEdit.save.tasksAdded", "tasksAdded"],
  ["processEdit.save.tasksRemoved", "tasksRemoved"],
  ["processEdit.save.tasksRenamed", "tasksRenamed"],
  ["processEdit.save.tasksRetyped", "tasksRetyped"],
  ["processEdit.save.linksChanged", "links"],
] as const;

/**
 * The save bar (ProcessEdit designs): `●` and the unsaved count with a neutral chip per kind
 * (tasks drawn, deleted, renamed, retyped; links changed) and for the links the save removes
 * (steps of deleted tasks, mappings of deleted lanes), then the live check chips of the working
 * copy (as the Editor's diagnostics panel: new errors, new and fixed findings), `Strg S`,
 * "Verwerfen" and "Speichern" (primary; where the page saves, `processSaveMode`; off while the
 * live check has a new error). A drawing change the counts do not cover (shapes moved, flows
 * redrawn) says "Ungespeicherte Änderungen am Diagramm" instead of a number.
 */
export function SaveBar(props: {
  readonly dirty: boolean;
  readonly drawingDirty: boolean;
  /** A new diagram (web-process-new-diagram): unsaved until its first save. */
  readonly created: boolean;
  /** Something to discard: the user changed something (a new diagram's template is not). */
  readonly touched: boolean;
  readonly counts: UnsavedCounts;
  readonly removedLinks: number;
  readonly findings: LiveFindings | undefined;
  readonly saves: boolean;
  readonly canSave: boolean;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const { counts } = props;
  const tasks = counts.tasksAdded + counts.tasksRemoved + counts.tasksRenamed + counts.tasksRetyped;
  const counted = counts.total > 0 && (!props.drawingDirty || tasks > 0);
  return (
    <section
      aria-label={t("processEdit.save.label")}
      className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-border bg-surface py-2.5 pr-3 pl-4"
    >
      {props.dirty ? (
        <>
          <span aria-hidden="true" className="text-text-2">
            ●
          </span>
          <b className="text-[13px]">
            {counted
              ? t("processEdit.save.unsavedCount", { count: counts.total })
              : props.created
                ? t("processEdit.save.newDiagram")
                : t(
                    props.drawingDirty
                      ? "processEdit.save.unsaved"
                      : "processEdit.save.unsavedLinks",
                  )}
          </b>
          {CHANGE_CHIPS.map(([label, kind]) =>
            counts[kind] > 0 ? (
              <Chip key={kind} tone="neutral">
                {t(label, { count: counts[kind] })}
              </Chip>
            ) : null,
          )}
          {props.removedLinks > 0 && (
            <Chip tone="neutral">
              {t("processEdit.save.linksRemoved", { count: props.removedLinks })}
            </Chip>
          )}
          {props.findings !== undefined && <FindingsSummary findings={props.findings} />}
        </>
      ) : (
        <span className="text-[13px] text-text-3">{t("processEdit.save.clean")}</span>
      )}
      <span className="flex-1" />
      {props.saves && (
        <span aria-hidden="true" className="font-mono text-text-muted text-xs">
          {t("editor.save.shortcut")}
        </span>
      )}
      <Button disabled={!props.dirty || !props.touched} onClick={props.onDiscard}>
        {t("processEdit.save.discard")}
      </Button>
      {props.saves && (
        <Button
          variant="primary"
          disabled={!props.canSave}
          aria-keyshortcuts="Control+S Meta+S"
          onClick={props.onSave}
        >
          {t("editor.save.action")}
        </Button>
      )}
    </section>
  );
}

/**
 * The save bar's live check (ProcessEdit designs, the Editor diagnostics panel's chips): new errors
 * (OK at 0; else the error chip, which says they block the save: the "no new errors" gate,
 * ADR-0021), then the new and the fixed findings when there are any.
 */
function FindingsSummary(props: { readonly findings: LiveFindings }) {
  const { t } = useTranslation();
  const { introduced, resolved, blocking } = props.findings;
  return (
    <>
      <span aria-hidden="true" className="h-5 w-px bg-border" />
      {blocking.length > 0 ? (
        <Chip tone="error">{t("processEdit.save.blocking", { count: blocking.length })}</Chip>
      ) : (
        <Chip tone="ok">{t("processEdit.save.newErrors", { count: 0 })}</Chip>
      )}
      {introduced.length > 0 && (
        <Chip tone="neutral">
          {t("processEdit.save.introduced", { number: introduced.length })}
        </Chip>
      )}
      {resolved.length > 0 && (
        <Chip tone="ok">{t("processEdit.save.resolved", { number: resolved.length })}</Chip>
      )}
    </>
  );
}
