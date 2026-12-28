/**
 * „Geänderte Dokumente“ on the review page (#570): each document the proposal adds, changes or removes, with what is new about
 * it in words and its text to read, new and removed passages marked. For every audience.
 */
import type { ProposalReview } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import type { DiagnosticLabels } from "../diagnostics/render";
import { useWriterNote } from "../documents/document-approval";
import { DocumentMarkdown } from "../documents/document-markdown";
import { documentTextQuery } from "../documents/queries";
import { TextDifference } from "../documents/text-difference-view";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { useCompiled } from "../views/compiled";
import { Chip } from "../views/ui/panel";
import { changesText, type DocumentChange, documentChanges, textPlaces } from "./document-review";
import { mergeCommit, viewsRef } from "./proposal-review";
import {
  ElementBlock,
  type ProposalReviewContext,
  type ProposalReviewSlots,
} from "./proposal-review-page";
import { ReviewPanel } from "./review-panel";

/** Texts that are read at once; of the others each on demand, as an import can bring dozens. */
const READ_AT_ONCE = 5;

export function DocumentChanges(props: {
  readonly context: ProposalReviewContext & { readonly review: ProposalReview };
  readonly names: DiagnosticLabels;
  readonly elementActions: ProposalReviewSlots["elementActions"];
}) {
  const { t } = useTranslation();
  const { context, names } = props;
  const changes = documentChanges(context.review.diff);
  if (changes.length === 0) return null;
  const counts = (["added", "changed", "removed"] as const).flatMap((change) => {
    const count = changes.filter((one) => one.change === change).length;
    const label = t(`proposals.review.changes.${change}`);
    return count === 0 ? [] : [t("proposals.review.changes.count", { label, count })];
  });
  return (
    <ReviewPanel
      title={t("proposals.documents.title")}
      hint={<span className="text-[13px] text-text-muted">{counts.join(" · ")}</span>}
    >
      {changes.map((change, index) => (
        <ElementBlock
          key={`${change.change}:${change.entry.key}`}
          block={change}
          review={context.review}
          names={names}
          action={props.elementActions?.(context, change.entry.key)}
        >
          <ChangedText
            change={change}
            context={context}
            name={names.element(change.entry.key)}
            atOnce={index < READ_AT_ONCE}
          />
        </ElementBlock>
      ))}
    </ReviewPanel>
  );
}

function ChangedText(props: {
  readonly change: DocumentChange;
  readonly context: ProposalReviewContext & { readonly review: ProposalReview };
  readonly name: string;
  readonly atOnce: boolean;
}) {
  const { t } = useTranslation();
  const toRef = useOtherRefSearch();
  const { change, context, name } = props;
  const { proposal, review } = context;
  const [open, setOpen] = useState(props.atOnce);
  const own = useCompiled(proposal.head).data?.model;
  const { before, after } = textPlaces(change, review, proposal, own);
  const ref = viewsRef(proposal);
  const text = changesText(change, review);
  return (
    <div className="mt-3 space-y-3" data-document-change={change.entry.key}>
      {text && open && after !== undefined && <AiMark place={after} />}
      {text &&
        (open ? (
          <Texts before={before} after={after} />
        ) : (
          <Button onClick={() => setOpen(true)}>
            {t("proposals.documents.show")}
            <span className="sr-only">: {name}</span>
          </Button>
        ))}
      {text && after !== undefined && after.commit === mergeCommit(proposal) && (
        <Writer place={after} />
      )}
      {change.change !== "removed" && (
        <p className="text-[13px]">
          <Link
            to="/r/$ref/e/documents/$key"
            params={{ ref, key: after?.commit === proposal.head ? after.key : change.entry.key }}
            search={{ ...toRef(ref), scenario: undefined }}
            aria-label={t("proposals.documents.openNamed", { name })}
            className="font-semibold"
          >
            {t("proposals.documents.open")}
          </Link>
        </p>
      )}
    </div>
  );
}

type Place = { readonly commit: string; readonly key: DocumentKey };

function Texts(props: { readonly before: Place | undefined; readonly after: Place | undefined }) {
  const { t } = useTranslation();
  const { before, after } = props;
  const old = useText(before);
  const now = useText(after);
  let body: ReactNode;
  if (old.isError || now.isError) {
    return (
      <p role="alert" className="text-sm text-text-3">
        {t("proposals.documents.failed")}
      </p>
    );
  }
  if ((before !== undefined && old.data === undefined) || (after && now.data === undefined)) {
    return (
      <p role="status" className="text-sm text-text-muted">
        {t("documents.text.loading")}
      </p>
    );
  }
  const [was, is] = [old.data, now.data];
  if (was?.text != null && is?.text != null) {
    body = (
      <TextDifference
        before={{ title: t("proposals.documents.before"), text: was.text, pictures: was.pictures }}
        after={{ title: t("proposals.documents.after"), text: is.text, pictures: is.pictures }}
        headingLevel={3}
      />
    );
  } else if (is?.text != null) {
    body = <DocumentMarkdown text={is.text} pictures={is.pictures} headingLevel={3} />;
  } else if (was?.text != null) {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-text-2">{t("proposals.documents.removedText")}</p>
        <div className="border-border-control border-l-[3px] pl-3 text-text-muted">
          <DocumentMarkdown text={was.text} pictures={was.pictures} headingLevel={3} />
        </div>
      </div>
    );
  } else {
    body = <p className="text-sm text-text-3">{t("proposals.documents.noText")}</p>;
  }
  return body;
}

function useText(place: Place | undefined) {
  return useQuery({
    ...documentTextQuery(place?.commit ?? "", place?.key ?? "document:none"),
    enabled: place !== undefined,
    // The text of a commit never changes.
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** „Mit KI entworfen“: for whoever approves the text (#577). */
function AiMark({ place }: { readonly place: Place }) {
  const { t } = useTranslation();
  const { data } = useText(place);
  if (data?.aiDraft !== true) return null;
  return (
    <p className="m-0">
      <Chip>{t("documents.aiDraft.mark")}</Chip>
    </p>
  );
}

/** After the merge: who let the text in and who wrote it. */
function Writer({ place }: { readonly place: Place }) {
  const { data } = useText(place);
  const note = useWriterNote(data);
  return note === null ? null : <p className="text-[13px] text-text-2">{note}</p>;
}
