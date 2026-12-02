import type { RefInfo, ScenarioRefreshSource } from "@c4visual/api-contract";
import { type FormEvent, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent } from "../../components/ui/dialog";
import { isCompileErrors, type RefreshProblem } from "../proposals/proposal-refresh";
import { RefreshDialog } from "../proposals/proposal-refresh-dialog";
import { problemValues } from "../proposals/proposal-text";
import { EditErrorsButton, NewErrorList } from "../proposals/refresh-errors";
import { LABEL, RefDialogHeader } from "./create-ref-dialogs";
import { scenarioRefreshSubject, useScenarioRefresh } from "./fork-notice";
import { SCENARIO_REFRESH_SOURCE, scenarioRefreshSources } from "./scenario-refresh";
import { scenarioSlug } from "./scenarios";

/**
 * "Aktualisieren aus …" (ADR-0023): a scenario refreshed from a source the
 * Expert picks, `main` or another scenario. Following the approved parts of the scenario refresh
 * (docs/design/README.md "Szenario-Abgleich"): the 520px dialog of
 * the ref switcher (header, body, footer) with "Quelle", a native select like the Ausgangsstand
 * of "Szenario anlegen", and "Abbrechen" / "Aktualisieren". Without a conflict the refresh runs at
 * once and the dialog closes; a conflict opens the conflict dialog with the chosen source in
 * place of `main` ("Szenario <slug> aus <source> aktualisieren"), whose "Abbrechen" comes back
 * here. A refusal is the dialog's neutral note; one for new errors lists them under its text
 * (`NewErrorList`) and ends with "Dateien im Vergleich bearbeiten", which opens the
 * conflict dialog with the files the errors point to.
 */
export function RefreshScenarioDialog(props: {
  /** The scenario, `scenario/<slug>`; `undefined` while the dialog is closed. */
  readonly scenario: string | undefined;
  /** The ref list, for the sources: `main` and the other scenarios. */
  readonly refs: readonly RefInfo[];
  readonly onClose: () => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  if (props.scenario === undefined) return null;
  const slug = scenarioSlug(props.scenario);
  if (slug === undefined) return null;
  // A new key per opening, so the source starts at `main` and no earlier refusal shows.
  return <RefreshFlow key={props.scenario} {...props} scenario={props.scenario} slug={slug} />;
}

/**
 * "The scenario or <source> has changed meanwhile": the fork notice's text says the notice shows
 * the current state, so this dialog says its own (the heads are read again on the next press).
 */
function problemKey(
  problem: RefreshProblem,
): RefreshProblem["key"] | "scenarios.refresh.from.moved" {
  return problem.key === "scenarios.refresh.problem.moved"
    ? "scenarios.refresh.from.moved"
    : problem.key;
}

function RefreshFlow(props: {
  readonly scenario: string;
  readonly slug: string;
  readonly refs: readonly RefInfo[];
  readonly onClose: () => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const sources = scenarioRefreshSources(props.scenario, props.refs);
  const [picked, setPicked] = useState<ScenarioRefreshSource>(SCENARIO_REFRESH_SOURCE);
  // A picked source that left the ref list (archived meanwhile, a 404 reloads the list) falls back
  // to `main`, so the select and the next refresh agree.
  const from = sources.includes(picked) ? picked : SCENARIO_REFRESH_SOURCE;
  // The source last sent; `undefined` once another one is picked.
  const [sent, setSent] = useState<ScenarioRefreshSource | undefined>(undefined);
  const refresh = useScenarioRefresh(props.scenario, props.slug, from, props.onClose);
  // A refusal names the source it was sent for: it stays after that source left the list, and no
  // longer applies once another source is picked.
  const problem =
    sent !== undefined && refresh.problem?.params.target === sent ? refresh.problem : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (refresh.pending) return;
    setSent(from);
    void refresh.start();
  };

  return (
    <>
      <Dialog
        open={!refresh.dialog}
        onOpenChange={(open) => !open && !refresh.pending && props.onClose()}
      >
        <DialogContent className="w-[520px]" onCloseAutoFocus={props.onCloseAutoFocus}>
          <form onSubmit={submit} noValidate>
            <RefDialogHeader
              title={t("scenarios.refresh.from.title", { slug: props.slug })}
              description={
                <Trans
                  i18nKey="scenarios.refresh.from.description"
                  values={{ ref: props.scenario }}
                  components={{ mono: <span className="font-mono text-xs" /> }}
                />
              }
            />
            <div className="flex flex-col gap-4 px-[18px] py-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-from`} className={LABEL}>
                  {t("scenarios.refresh.from.source")}
                </label>
                <select
                  id={`${id}-from`}
                  value={from}
                  disabled={refresh.pending}
                  onChange={(event) => {
                    setPicked(event.currentTarget.value as ScenarioRefreshSource);
                    setSent(undefined);
                  }}
                  className="min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text disabled:bg-surface-subtle disabled:text-text-muted"
                >
                  {sources.map((source) => (
                    <option key={source} value={source}>
                      {source === SCENARIO_REFRESH_SOURCE
                        ? t("scenarios.refresh.from.main")
                        : source}
                    </option>
                  ))}
                </select>
              </div>
              {problem !== undefined && (
                // The ref dialogs' neutral note (`ProblemNote`), as a block: it may hold a list.
                <div
                  role="alert"
                  data-refresh-notice={problem.key.slice(problem.key.lastIndexOf(".") + 1)}
                  className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
                >
                  <p>
                    <Trans
                      i18nKey={problemKey(problem)}
                      values={problemValues(problem.params, t)}
                      components={{
                        b: <b className="font-semibold" />,
                        mono: <span className="font-mono text-xs" />,
                      }}
                    />
                  </p>
                  {problem.errors !== undefined && <NewErrorList errors={problem.errors} />}
                  {/* The source's files the errors point to, edited in the dialog. */}
                  {isCompileErrors(problem) && <EditErrorsButton onClick={refresh.openDialog} />}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button onClick={props.onClose} disabled={refresh.pending}>
                {t("scenarios.create.cancel")}
              </Button>
              <Button type="submit" variant="primary" disabled={refresh.pending}>
                {refresh.pending
                  ? t("proposals.refresh.pending")
                  : t("scenarios.refresh.from.submit")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <RefreshDialog
        subject={scenarioRefreshSubject(
          props.scenario,
          props.slug,
          t("scenarios.refresh.dialog.title", { slug: props.slug, target: from }),
          from,
        )}
        open={refresh.dialog}
        pending={refresh.pending}
        onClose={refresh.closeDialog}
        onLoadProblem={(next) => {
          refresh.closeDialog();
          void refresh.reload(next);
        }}
        onRefresh={refresh.resolve}
      />
    </>
  );
}
