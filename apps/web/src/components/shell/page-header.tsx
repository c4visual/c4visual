import { useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  useOpenedArchive,
  useOpenedArchiveName,
} from "../../features/scenarios/archived-scenarios";
import { ScenarioForkNotice } from "../../features/scenarios/fork-notice";
import { ScenarioProposalNote } from "../../features/scenarios/scenario-proposal-note";
import { cn } from "../../lib/utils";
import { usePageTitle } from "../../theme/page-title";
import { PageHelpLink } from "./help-link";

const TITLE = "font-semibold text-[28px] leading-9 tracking-[-0.01em]";

/**
 * Page header (docs/design/README.md): 13px eyebrow (section · context), the h1, then a 14px
 * subtitle; actions sit on the right and, where they do not fit beside the title, wrap below it
 * together: one group, so that no single button is left on a row of its own under the title
 * (the German "Hochladen" of the Expert landscape). A long word or key in the title breaks instead
 * of widening the page on a phone. A `titleChip` sits next to
 * the h1, 10px after it (the process editor's "neu", the `ProcessEntry` design). On a
 * scenario the fork notice follows it (`ScenarioForkNotice`), so every scenario page has it under
 * its header, and under it the scenario note of its proposal for `main` (`ScenarioProposalNote`).
 *
 * The header also names the page for the browser tab and the route announcement (`usePageTitle`): a
 * `title` that is a string, else `documentTitle` (the plain name of a title with markup), with the
 * page's ref when that is not `main` (an opened archive head by its scenario and generation).
 */
export function PageHeader(props: {
  readonly eyebrow: ReactNode;
  /**
   * A breadcrumb in the eyebrow's place (the landscape's levels): a `nav` of its own, so
   * it is not wrapped in the eyebrow's paragraph.
   */
  readonly trail?: ReactNode;
  readonly title: ReactNode;
  /** The page's name for the browser tab where `title` is not a string. */
  readonly documentTitle?: string;
  /** A chip after the h1, outside it, so the heading's name stays the title. */
  readonly titleChip?: ReactNode;
  readonly subtitle?: ReactNode;
  readonly actions?: ReactNode;
}) {
  const ref = useParams({ strict: false, select: (params) => params.ref });
  const archive = useOpenedArchive(ref);
  const archiveName = useOpenedArchiveName();
  usePageTitle(
    props.documentTitle ?? (typeof props.title === "string" ? props.title : undefined),
    ref,
    archive === undefined ? undefined : archiveName(archive),
  );
  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-[1_1_420px]">
          {props.trail ?? <p className="mb-1 text-[13px] text-text-muted">{props.eyebrow}</p>}
          {/* One h1 element with or without the chip: it never remounts when the chip shows. */}
          <h1 className={cn(TITLE, "inline align-middle [overflow-wrap:anywhere]")}>
            {props.title}
          </h1>
          {props.titleChip !== undefined && (
            <span className="ml-2.5 inline-block align-middle">{props.titleChip}</span>
          )}
          <span className="ml-2 inline-block align-middle">
            <PageHelpLink />
          </span>
          {props.subtitle !== undefined && (
            <p className="mt-1.5 text-sm text-text-3">{props.subtitle}</p>
          )}
        </div>
        {/* One flex item: the actions wrap as a group. Empty (an action that renders nothing,
            as the upload without the right), it takes no gap. */}
        <div className="flex min-w-0 max-w-full flex-wrap items-end gap-4 empty:hidden">
          {props.actions}
        </div>
      </div>
      <ScenarioForkNotice />
      <ScenarioProposalNote />
    </>
  );
}
