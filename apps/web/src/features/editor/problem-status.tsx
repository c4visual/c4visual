/**
 * The start of the editor's status line: the open file's findings in words, each
 * with its severity icon and text colour (`SeverityIcon`, never colour alone), a zero muted, then
 * ↑ and ↓ to the previous and next finding (Umschalt+F8 and F8, Monaco's marker navigation). A
 * click on the counts goes to the next finding, as F8 does. The counts are the working copy's
 * compile, as the file tree's chips (`findingCounts`).
 */
import { SeverityIcon } from "@c4visual/diagram-ui";
import type { Severity } from "@c4visual/model";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import type { SeverityCounts } from "./file-tree-model";
import type { ProblemDirection } from "./monaco/editor-session";

/** The status line's order: errors first. */
const SEVERITIES: readonly Severity[] = ["error", "warning", "info"];

/** The severity text colours of `SEVERITY_CHIP` (diagram-ui), without the chip's fill. */
const SEVERITY_TEXT: Readonly<Record<Severity, string>> = {
  error: "text-error-text",
  warning: "text-warning-text",
  info: "text-info-text",
};

const ARROW_BUTTON =
  "inline-flex size-[18px] cursor-pointer items-center justify-center rounded text-text-2 hover:bg-surface-subtle";

export function ProblemStatus(props: {
  /** The open file's counts; `undefined` until the working copy has compiled. */
  readonly counts: SeverityCounts | undefined;
  readonly onNavigate: (direction: ProblemDirection) => void;
}) {
  const { t } = useTranslation();
  const counts = props.counts ?? { error: 0, warning: 0, info: 0 };
  const next = t("editor.status.next");
  const previous = t("editor.status.previous");
  const words = SEVERITIES.map((severity) =>
    t(`editor.files.count.${severity}`, { count: counts[severity] }),
  );
  return (
    <span className="inline-flex items-center gap-1.5" data-problem-status>
      <button
        type="button"
        // The name lists the counts (the dots between them are decorative), the title says the click.
        aria-label={words.join(", ")}
        title={t("editor.status.toNext")}
        aria-keyshortcuts="F8"
        onClick={() => props.onNavigate("next")}
        className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-0.5 hover:bg-surface-subtle"
      >
        {SEVERITIES.map((severity, index) => (
          <Fragment key={severity}>
            {index > 0 && (
              <span aria-hidden="true" className="text-text-muted">
                ·
              </span>
            )}
            <span
              data-severity={severity}
              className={cn(
                "inline-flex items-center gap-1",
                counts[severity] > 0 ? SEVERITY_TEXT[severity] : "text-text-muted",
              )}
            >
              <SeverityIcon severity={severity} />
              {words[index]}
            </span>
          </Fragment>
        ))}
      </button>
      <button
        type="button"
        aria-label={previous}
        title={previous}
        aria-keyshortcuts="Shift+F8"
        onClick={() => props.onNavigate("previous")}
        className={ARROW_BUTTON}
      >
        <ChevronUp aria-hidden="true" className="size-3.5" strokeWidth={2} />
      </button>
      <button
        type="button"
        aria-label={next}
        title={next}
        aria-keyshortcuts="F8"
        onClick={() => props.onNavigate("next")}
        className={ARROW_BUTTON}
      >
        <ChevronDown aria-hidden="true" className="size-3.5" strokeWidth={2} />
      </button>
    </span>
  );
}
