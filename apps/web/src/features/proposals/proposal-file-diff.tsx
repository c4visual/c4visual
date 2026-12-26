import type { ProposalDetail, ProposalReview } from "@c4visual/api-contract";
import { isDocumentPath } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { type ComponentType, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { workspaceFileQuery } from "../views/compiled";
import type { ConflictCompareEditorProps } from "./conflict-compare-editor";
import { mergeCommit } from "./proposal-review";

export interface FileComparison {
  readonly path: string;
  readonly change: ProposalReview["files"][number]["change"];
  readonly before: string | null;
  readonly after: string;
}

/** A clean open merge result has no ref. Show proposal edits, never a fabricated merge commit. */
export function fileComparison(
  review: ProposalReview,
  proposal: ProposalDetail,
  file: ProposalReview["files"][number],
): FileComparison | undefined {
  // Older servers cannot safely map paths from the virtual merge back onto raw commits.
  if (review.compared === "merge" && review.textFiles === undefined) return undefined;
  const after = review.compared === "merged" ? mergeCommit(proposal) : review.head;
  if (after === undefined) return undefined;
  return {
    ...file,
    before: review.compared === "merge" ? review.mergeBase : review.from,
    after,
  };
}

type Surface = ComponentType<ConflictCompareEditorProps>;

/** Only mounted on an explicit file action, including BPMN XML. No workspace-wide read. */
export function ProposalFileDiff(props: {
  readonly comparison: FileComparison;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-108px)] w-[1100px] flex-col">
        <div className="flex flex-col gap-2 border-border border-b px-[18px] py-4">
          <DialogTitle>{t("proposals.review.files.compareTitle")}</DialogTitle>
          <DialogDescription className="break-all font-mono text-xs">
            {props.comparison.path}
          </DialogDescription>
        </div>
        <div className="min-h-0 overflow-y-auto px-[18px] py-4">
          <ComparisonBody comparison={props.comparison} />
        </div>
        <div className="flex justify-end border-border border-t px-[18px] py-3">
          <Button variant="secondary" onClick={props.onClose}>
            {t("proposals.review.files.closeCompare")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Whether a side is a document's text the server cannot read (not UTF-8, above 1 MiB): the review
 * lists the file, but its read answers `file_not_found`. Trying again does not help.
 */
function isUnreadableText(path: string, error: Error | null): boolean {
  return (
    isDocumentPath(path) && error instanceof ApiRequestError && error.code === "file_not_found"
  );
}

function ComparisonBody({ comparison }: { readonly comparison: FileComparison }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const needsBefore = comparison.before !== null && comparison.change !== "added";
  const needsAfter = comparison.change !== "deleted";
  const before = useQuery({
    ...workspaceFileQuery(comparison.before ?? "", comparison.path),
    enabled: needsBefore,
  });
  const after = useQuery({
    ...workspaceFileQuery(comparison.after, comparison.path),
    enabled: needsAfter,
  });
  const original = comparison.before === null || comparison.change === "added" ? "" : before.data;
  const modified = comparison.change === "deleted" ? "" : after.data;
  const [surface, setSurface] = useState<Surface>();
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    void import("./conflict-compare-editor").then(
      ({ ConflictCompareEditor }) => current && setSurface(() => ConflictCompareEditor),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, []);
  const unreadable = [
    ...(isUnreadableText(comparison.path, before.error) ? [comparison.before ?? ""] : []),
    ...(isUnreadableText(comparison.path, after.error) ? [comparison.after] : []),
  ];
  if (unreadable.length > 0) {
    return (
      <p role="alert">
        {t("proposals.review.files.compareUnreadable", {
          count: unreadable.length,
          commits: unreadable.map(shortCommit).join(", "),
        })}
      </p>
    );
  }
  if ((needsBefore && before.isError) || (needsAfter && after.isError)) {
    return <p role="alert">{t("proposals.review.files.compareError")}</p>;
  }
  if (original === undefined || modified === undefined) {
    return <p role="status">{t("proposals.review.files.compareLoading")}</p>;
  }
  const originalLabel = t("proposals.review.files.before", {
    commit:
      comparison.before === null
        ? t("proposals.review.files.empty")
        : shortCommit(comparison.before),
  });
  const modifiedLabel = t("proposals.review.files.after", {
    commit: shortCommit(comparison.after),
  });
  const Editor = surface;
  return (
    <>
      <p className="mb-3 text-[13px] text-text-3">{t("proposals.review.files.compareHint")}</p>
      <div className="mb-2 grid grid-cols-2 gap-3 font-mono text-xs text-text-3">
        <span>{originalLabel}</span>
        <span>{modifiedLabel}</span>
      </div>
      {failed ? (
        <>
          <p role="alert" className="mb-2 text-sm">
            {t("proposals.review.files.editorUnavailable")}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <textarea
              aria-label={originalLabel}
              value={original}
              readOnly
              className="h-[60dvh] min-h-[280px] min-w-0 overflow-auto border border-border-control p-2 font-mono text-xs"
            />
            <textarea
              aria-label={modifiedLabel}
              value={modified}
              readOnly
              className="h-[60dvh] min-h-[280px] min-w-0 overflow-auto border border-border-control p-2 font-mono text-xs"
            />
          </div>
        </>
      ) : (
        <div className="relative h-[60dvh] min-h-[280px] overflow-hidden rounded-lg border border-border-control">
          {Editor !== undefined && (
            <Editor
              path={comparison.path}
              original={original}
              originalLabel={originalLabel}
              value={modified}
              ariaLabel={modifiedLabel}
              locale={locale}
              readOnly
              onChange={() => {}}
              onReady={() => setReady(true)}
              onUnavailable={() => setFailed(true)}
            />
          )}
          {!ready && (
            <p
              role="status"
              className="absolute inset-0 flex items-center justify-center bg-surface text-sm text-text-3"
            >
              {t("proposals.review.files.compareLoading")}
            </p>
          )}
        </div>
      )}
    </>
  );
}
