/**
 * The editor's diagnostics panel (Editor designs, "Diagnosen"; editor-live-preview): the working
 * copy's findings against the loaded commit, below the editor and the preview. "Änderungen" (the
 * default) lists the new findings with a neutral "neu" chip and the fixed ones in `text-3` with an
 * OK "behoben" chip; "Alle" every finding of the working copy. The chips count the new errors,
 * the new and the fixed findings. A row's `file:line` opens that place in the editor and selects
 * the finding's whole range.
 */
import { Fragment, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { ExplanationRow, useExplanations } from "../diagnostics/diagnostic-explanation";
import { type DiagnosticLabels, diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { Chip, PanelMessage, SEVERITY_TEXT, Segmented } from "../views/ui/panel";
import type { CompiledParams } from "../working-copy/worker/protocol";
import { deltaCounts, type FindingRow, type FindingsMode, findingRows } from "./findings-delta";
import type { CursorPosition } from "./monaco/editor-session";
import { type CompiledSide, findingsDelta } from "./save";
import type { WorkingCopyStore } from "./working-copy-store";

/** Rows shown; the rest is counted. */
const MAX_ROWS = 100;

export interface DiagnosticsPanelProps {
  readonly store: WorkingCopyStore;
  /** The loaded commit's compile (`useBaseSide`): `undefined` while it loads. */
  readonly base: { readonly side: CompiledSide | undefined; readonly failed: boolean };
  /** The working copy's newest compile (as `c4v/compiled`). */
  readonly compiled: CompiledParams | undefined;
  readonly currentRef: string;
  /** A row's location: show that file and select the range from `at` to `end` (if any). */
  readonly onOpen: OpenFinding;
  /** The panel's size in the page's layout (full screen: 240px, scrolling). */
  readonly className?: string;
}

type OpenFinding = (path: string, at: CursorPosition, end?: CursorPosition) => void;

export function DiagnosticsPanel(props: DiagnosticsPanelProps) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { store, compiled } = props;
  const before = props.base.side;
  const [chosen, setMode] = useState<FindingsMode>("changes");
  // Without the loaded commit there is nothing to compare: every finding of the working copy.
  const comparable = !props.base.failed;
  const mode: FindingsMode = comparable ? chosen : "all";
  const after = compiled?.result;
  const delta = useMemo(
    () =>
      after === undefined
        ? undefined
        : before === undefined
          ? comparable
            ? undefined
            : { introduced: [], resolved: [] }
          : findingsDelta(before, after, store),
    [before, after, store, comparable],
  );
  const labels = useMemo(
    (): SideLabels => ({
      before: diagnosticLabels(before?.model, audience),
      after: diagnosticLabels(after?.model, audience),
    }),
    [before, after, audience],
  );
  const ref = refDisplayName(props.currentRef);
  const counts = delta === undefined ? undefined : deltaCounts(delta);
  const rows = useMemo(
    () =>
      delta === undefined || after === undefined
        ? undefined
        : findingRows(delta, after.diagnostics, mode, store),
    [delta, after, mode, store],
  );

  return (
    <section
      aria-label={t("editor.diagnostics.title")}
      className={cn("min-w-0 rounded-xl border border-border bg-surface", props.className)}
    >
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
        <h2 className="font-semibold text-base">{t("editor.diagnostics.title")}</h2>
        {counts !== undefined && comparable && (
          <>
            <Chip tone={counts.errors > 0 ? "error" : "ok"}>
              {t("editor.diagnostics.newErrors", { count: counts.errors })}
            </Chip>
            <Chip>{t("editor.diagnostics.introduced", { number: counts.introduced })}</Chip>
            <Chip tone="ok">{t("editor.diagnostics.resolved", { number: counts.resolved })}</Chip>
          </>
        )}
        <span className="flex-[1_1_0]" />
        <span className="text-text-muted text-xs">
          {store.base === null ? (
            t("editor.diagnostics.baseEmpty", { ref })
          ) : (
            <Trans
              i18nKey="editor.diagnostics.base"
              values={{ commit: shortCommit(store.base) }}
              components={{ commit: <span className="font-mono" /> }}
            />
          )}
        </span>
        {comparable && (
          <Segmented
            label={t("editor.diagnostics.modes")}
            options={[
              { value: "changes" as const, label: t("editor.diagnostics.changes") },
              {
                value: "all" as const,
                label: t("editor.diagnostics.all", { number: after?.diagnostics.length ?? 0 }),
              },
            ]}
            value={mode}
            onChange={setMode}
          />
        )}
      </div>
      {!comparable && <PanelMessage>{t("editor.diagnostics.unavailable")}</PanelMessage>}
      {rows === undefined ? (
        <PanelMessage>
          <span role="status">{t("editor.diagnostics.loading")}</span>
        </PanelMessage>
      ) : rows.length === 0 ? (
        <PanelMessage>
          {t(mode === "changes" ? "editor.diagnostics.noChanges" : "editor.diagnostics.none")}
        </PanelMessage>
      ) : (
        <FindingsTable rows={rows} labels={labels} onOpen={props.onOpen} />
      )}
    </section>
  );
}

interface SideLabels {
  /** Names at the loaded commit: the fixed findings. */
  readonly before: DiagnosticLabels;
  /** Names in the working copy: every other finding. */
  readonly after: DiagnosticLabels;
}

function FindingsTable(props: {
  readonly rows: readonly FindingRow[];
  readonly labels: SideLabels;
  readonly onOpen: OpenFinding;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const expert = props.labels.after.technical;
  const explanations = useExplanations<HTMLDivElement>(
    props.rows.slice(0, MAX_ROWS).map(({ diagnostic }) => diagnostic),
  );
  return (
    <>
      <div
        ref={explanations.region}
        className="@container relative overflow-x-auto overflow-y-hidden"
      >
        <table className="w-full min-w-[640px] border-collapse text-[13px]">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("review.diagnostics.column.severity")}</th>
              <th scope="col">{t("review.diagnostics.column.message")}</th>
              <th scope="col">{t("review.diagnostics.column.source")}</th>
              {expert && <th scope="col">{t("review.diagnostics.column.code")}</th>}
              <th scope="col">{t("editor.save.diagnosticState")}</th>
            </tr>
          </thead>
          <tbody>
            {props.rows.slice(0, MAX_ROWS).map((row, index) => {
              const { diagnostic, state } = row;
              const resolved = state === "resolved";
              const labels = resolved ? props.labels.before : props.labels.after;
              const { name, explanation } = explanations.of(index, diagnostic);
              return (
                // Findings may repeat; the position is their identity here.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                <Fragment key={index}>
                  <tr
                    className={cn(
                      "border-border border-b last:border-b-0",
                      resolved && "text-text-3",
                    )}
                    data-code={diagnostic.code}
                    data-state={state}
                  >
                    <td
                      className={cn(
                        "whitespace-nowrap px-4 py-2.5 align-top font-semibold",
                        !resolved && SEVERITY_TEXT[diagnostic.severity],
                      )}
                    >
                      {t(`diagnostics.severity.${diagnostic.severity}`)}
                    </td>
                    <td className="px-2 py-2.5 align-top">
                      {name}
                      <div>{diagnosticMessage(locale, diagnostic, labels)}</div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 align-top font-mono text-xs leading-5">
                      <Location row={row} onOpen={props.onOpen} />
                    </td>
                    {expert && (
                      <td className="whitespace-nowrap px-2 py-2.5 align-top font-mono text-text-muted text-xs leading-5">
                        {diagnostic.code}
                      </td>
                    )}
                    <td className="whitespace-nowrap px-4 py-2.5 text-right align-top">
                      {state !== "unchanged" && (
                        <Chip tone={resolved ? "ok" : "neutral"}>{t(`editor.save.${state}`)}</Chip>
                      )}
                    </td>
                  </tr>
                  {explanation !== undefined && (
                    <ExplanationRow columns={expert ? 5 : 4}>{explanation}</ExplanationRow>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {props.rows.length > MAX_ROWS && (
        <p className="border-border border-t px-4 py-2.5 text-[13px] text-text-3">
          {t("editor.save.more", { number: props.rows.length - MAX_ROWS })}
        </p>
      )}
    </>
  );
}

/**
 * `file:line` as a link-styled button that opens the place and selects the range; plain text when
 * there is none.
 */
function Location(props: { readonly row: FindingRow; readonly onOpen: OpenFinding }) {
  const source = props.row.diagnostic.source;
  if (source === undefined) return null;
  const text = `${source.file}:${source.range.start.line + 1}`;
  const open = props.row.open;
  if (open === undefined) return <span className="text-text-muted">{text}</span>;
  return (
    <button
      type="button"
      onClick={() => props.onOpen(open.path, open.at, open.end)}
      className="cursor-pointer border-0 bg-transparent p-0 font-mono text-accent text-xs hover:underline"
    >
      {text}
    </button>
  );
}
