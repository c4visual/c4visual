import type { Diagnostic } from "@c4visual/model";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { useAudience } from "../../preferences/audience-provider";
import {
  type DiagnosticLabels,
  diagnosticLabels,
  diagnosticMessage,
  sourceText,
} from "../diagnostics/render";
import { NAMED_ERRORS } from "./proposal-refresh";

/**
 * The new errors a refresh would bring, named: the first `NAMED_ERRORS` as a list, the
 * rest counted ("und n weitere"). Each reads as the diagnostics list says it for the audience
 * (`labels`; by default element keys as DSL paths, which is all a refusal's 422 carries); in
 * Expert mode `file:line` and the code follow in Plex Mono, as plain text: the errors arise only
 * in the merge result, which has no ref to open (as a clean proposal's merge result).
 *
 * Under the conflict dialog's error note (the preview's errors) and under the neutral note of a
 * refused refresh (`RefreshProblem.errors`): a scenario's "Aus main aktualisieren" and
 * "Aktualisieren aus …", a proposal's "Aktualisieren". It inherits the note's colours.
 */
export function NewErrorList(props: {
  readonly errors: readonly Diagnostic[];
  readonly labels?: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const labels = props.labels ?? diagnosticLabels(undefined, audience);
  const named = props.errors.slice(0, NAMED_ERRORS);
  const more = props.errors.length - named.length;
  if (named.length === 0) return null;
  return (
    <>
      <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5">
        {named.map((error, index) => {
          const technical = labels.technical ? errorSource(error) : undefined;
          return (
            // Findings carry no id; their order is the server's (`compareDiagnostics`).
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed, sorted list
            <li key={index} data-blocking-error={error.code}>
              {diagnosticMessage(locale, error, labels)}
              {technical !== undefined && (
                <>
                  {" "}
                  <span className="font-mono text-xs [overflow-wrap:anywhere]" data-error-source="">
                    {technical}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <p className="mt-1">{t("proposals.refresh.dialog.blockedMore", { count: more })}</p>
      )}
    </>
  );
}

/**
 * "Dateien im Vergleich bearbeiten" (ADR-0023 update 2026-11-16): after a refresh refused
 * for new errors, the text button at the end of its note (the look of "Konflikte neu laden") that
 * opens the refresh dialog, where an Expert edits the files the errors point to. Experts and
 * admins in Expert mode only (`editsInDialog`).
 */
export function EditErrorsButton(props: { readonly onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={props.onClick}
      data-edit-errors=""
      className="mt-1 cursor-pointer font-semibold text-accent hover:text-accent-hover"
    >
      {t("proposals.refresh.editErrors")}
    </button>
  );
}

/** "catalog/interfaces.c4v:19 · C4V-REF-001"; the code alone for a workspace-level finding. */
export function errorSource(error: Diagnostic): string {
  const source = sourceText(error);
  return source === undefined ? error.code : `${source} · ${error.code}`;
}
