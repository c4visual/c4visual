/**
 * The element pages' „Content + side rail“ (the layout of Mein Bereich): the main
 * card fills the row (`ELEMENT_CARD`, never narrower than 640px), a rail of 360px on its right
 * holds „Befunde“ (the count chips and the findings) and, in Expert mode, „Quelle“ (the file and
 * „Im Editor öffnen“), each as its own panel. Card and rail wrap: below a 1016px content column
 * the rail sits under the card, as wide as it. The rail scrolls with the page (it holds no form).
 * Full-width tables (Spalten, Felder, the Datenhoheitsmatrix, „Was hängt an diesem System?“) stay
 * under card and rail. The header actions are the list pages' secondary buttons with an icon
 * (`HeaderButtonIcon`), each the sidebar icon of the section it opens.
 */
import type { CompanyModel, Diagnostic, SourceLocation } from "@c4visual/model";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { useExplanations } from "../diagnostics/diagnostic-explanation";
import { countSeverities, diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { SeverityCountChips } from "../diagnostics/severity";
import { OpenInEditorButton, SourceLink } from "../editor/source-link";
import { usePlainT } from "../views/text";
import { SEVERITY_TEXT } from "../views/ui/panel";

/** The main card's flex sizing in the row: it takes the width, at least 640px. */
export const ELEMENT_CARD = "flex-[999_1_640px]";

/** The panels' look in the rail (the record and table pages' former „Prüfergebnis“). */
const RAIL_PANEL =
  "flex min-w-0 flex-col gap-3.5 rounded-xl border border-border bg-surface px-5 py-[18px] text-[13px]";

/** The row of card and rail: `children` is the card, then the rail. */
export function ElementRow(props: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap items-start gap-4">{props.children}</div>;
}

/** The rail: a page's own panel, „Befunde“, then „Quelle“ for Experts. */
export function ElementRail(props: {
  readonly findings: readonly Diagnostic[];
  readonly model: CompanyModel;
  /** Where the element is declared: the „Quelle“ panel (Expert mode only). */
  readonly source: SourceLocation;
  readonly currentRef: string;
  /** A page's own panel, above the others (a document's „Angaben“). */
  readonly children?: ReactNode;
}) {
  const { audience } = useAudience();
  return (
    <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-4" data-rail="">
      {props.children}
      <FindingsPanel findings={props.findings} model={props.model} />
      {audience === "expert" && <SourcePanel source={props.source} currentRef={props.currentRef} />}
    </div>
  );
}

/** „Befunde“: the counts per severity, then the findings. */
function FindingsPanel(props: {
  readonly findings: readonly Diagnostic[];
  readonly model: CompanyModel;
}) {
  const t = usePlainT();
  return (
    <aside aria-label={t("explore.element.findings")} className={RAIL_PANEL}>
      <h2 className="font-semibold text-base">{t("explore.element.findings")}</h2>
      <SeverityCountChips counts={countSeverities(props.findings)} />
      <FindingList diagnostics={props.findings} model={props.model} />
    </aside>
  );
}

/** „Quelle“: the DSL path (`file:line`, a link to that line) on its own line, „Im Editor öffnen“. */
function SourcePanel(props: { readonly source: SourceLocation; readonly currentRef: string }) {
  const t = usePlainT();
  return (
    <aside aria-label={t("explore.element.source")} className={RAIL_PANEL}>
      <h2 className="font-semibold text-base">{t("explore.element.source")}</h2>
      <SourceLink
        source={props.source}
        currentRef={props.currentRef}
        className="min-w-0 break-all text-text-3"
      />
      <div className="flex flex-wrap gap-2">
        <OpenInEditorButton source={props.source} currentRef={props.currentRef} />
      </div>
    </aside>
  );
}

/** A header button's icon: 16px, the sidebar's stroke (as „Kennzahlenhandbuch herunterladen“). */
export function HeaderButtonIcon(props: { readonly icon: LucideIcon }) {
  const Icon = props.icon;
  return <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />;
}

/** The findings about the element: severity word, message, the code for Experts. */
export function FindingList(props: {
  readonly diagnostics: readonly Diagnostic[];
  readonly model: CompanyModel;
}) {
  const t = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const labels = diagnosticLabels(props.model, audience);
  const explanations = useExplanations<HTMLUListElement>(props.diagnostics);
  if (props.diagnostics.length === 0) {
    return <p className="m-0 text-text-3">{t("explore.element.noFindings")}</p>;
  }
  return (
    <ul ref={explanations.region} className="m-0 flex list-none flex-col gap-2.5 p-0">
      {props.diagnostics.map((diagnostic, index) => {
        const { name, explanation } = explanations.of(index, diagnostic);
        return (
          <li
            // Diagnostics have no id; their sorted position is stable for one commit.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={index}
            className="leading-[19px]"
            data-code={diagnostic.code}
          >
            <span className={cn("font-semibold", SEVERITY_TEXT[diagnostic.severity])}>
              {t(`diagnostics.severity.${diagnostic.severity}`)}
            </span>
            {labels.technical && (
              <span className="ml-2 font-mono text-text-muted text-xs">{diagnostic.code}</span>
            )}
            <br />
            {name}
            <span className="text-text-3">{diagnosticMessage(locale, diagnostic, labels)}</span>
            {explanation !== undefined && <div className="mt-2">{explanation}</div>}
          </li>
        );
      })}
    </ul>
  );
}
