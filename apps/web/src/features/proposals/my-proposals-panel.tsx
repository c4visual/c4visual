import type { ProposalListItem } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { diagnosticLabels } from "../diagnostics/render";
import { Chip } from "../views/ui/panel";
import { myStatusChip } from "./my-proposals";
import { keyUserLine } from "./proposal-line";
import { useProposalLineText, When } from "./proposal-line-text";
import { listDefaults } from "./proposal-list-search";
import { isRedacted, REDACTED_TEXT_KEYS } from "./proposal-redact";
import { originLabel } from "./proposal-text";
import { myProposalsQuery } from "./queries";

const ROW =
  "flex items-center gap-2.5 rounded-lg border border-border p-3 text-[13px] text-text no-underline hover:border-border-control hover:bg-surface-subtle hover:text-text";

/**
 * "Meine Vorschläge" on Mein Bereich (KeyUser design): the viewer's latest own proposals
 * (`MY_PROPOSALS_LIMIT`) and every older one with an open Rückfrage (`myProposalsQuery`,
 * `myProposalRows`), each a link with its title, a line "<summary> · <time>" and its status
 * chip ("Rückfrage" with "Rückfrage von <Name>" while one is open, "in Prüfung bei der IT" with
 * what it changes, "übernommen" with "Stand main", "abgelehnt" with the reason, "zurückgezogen"
 * with by whom: `keyUserLine`), then "Alle in Prüfung". `model` names the departments a
 * proposal changes and the elements of its change summary.
 */
export function MyProposalsPanel(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const userId = useSession().data?.user.id;
  const mine = useQuery({ ...myProposalsQuery(userId ?? ""), enabled: userId !== undefined });
  const labels = diagnosticLabels(props.model, "management");
  // "Alle in Prüfung": the viewer's own and their departments' proposals.
  const scope = listDefaults(audience).scope === "mine" ? {} : { scope: "mine" as const };

  let body: ReactNode;
  if (mine.isPending) {
    body = <Quiet role="status">{t("proposals.list.loading")}</Quiet>;
  } else if (mine.isError) {
    body = <Quiet role="alert">{t("proposals.list.error")}</Quiet>;
  } else if (mine.data.proposals.length === 0) {
    body = <Quiet role="status">{t("proposals.mine.empty")}</Quiet>;
  } else {
    body = mine.data.proposals.map((proposal) => (
      <MyProposalRow
        key={proposal.number}
        proposal={proposal}
        currentRef={props.currentRef}
        viewerId={userId}
        model={props.model}
        departmentName={(key) => labels.element(key)}
      />
    ));
  }
  return (
    <section
      aria-label={t("proposals.mine.title")}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <h2 className="m-0 font-semibold text-base">{t("proposals.mine.title")}</h2>
      {body}
      <Link
        to="/r/$ref/review"
        params={{ ref: props.currentRef }}
        search={scope}
        className="font-semibold text-[13px]"
      >
        {t("proposals.mine.all")}
      </Link>
    </section>
  );
}

function Quiet(props: { readonly role: "status" | "alert"; readonly children: ReactNode }) {
  return (
    <p role={props.role} className="m-0 text-[13px] text-text-3">
      {props.children}
    </p>
  );
}

/** One own proposal: the design's bordered row, a link as a whole. */
function MyProposalRow(props: {
  readonly proposal: ProposalListItem;
  readonly currentRef: string;
  readonly viewerId: string | undefined;
  readonly model: CompanyModel;
  readonly departmentName: (key: string) => string;
}) {
  const { t } = useTranslation();
  const { proposal } = props;
  const line = keyUserLine(proposal);
  const text = useProposalLineText({
    line,
    viewerId: props.viewerId,
    model: props.model,
    origin: proposal.origin,
    title: isRedacted(proposal, "title") ? undefined : proposal.title,
  });
  const chip = myStatusChip(proposal);
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <b className="font-semibold">
          {isRedacted(proposal, "title") ? t(REDACTED_TEXT_KEYS.title) : proposal.title}
        </b>
        <br />
        <span className="text-text-3">
          {line.kind === "none" ? (
            <Facts proposal={proposal} departmentName={props.departmentName} />
          ) : (
            text
          )}
          {line.kind === "none" || text !== null ? " · " : null}
          <When at={line.kind === "changesRequested" ? line.at : proposal.updatedAt} />
        </span>
      </span>
      <Chip tone={chip.tone} className={cn("whitespace-nowrap", chip.strong && "font-semibold")}>
        {chip.label === "proposals.mine.status.department"
          ? t(chip.label, { department: props.departmentName(chip.department ?? "") })
          : t(chip.label)}
      </Chip>
    </>
  );
  return (
    <Link
      to="/r/$ref/review/proposals/$number"
      params={{ ref: props.currentRef, number: String(proposal.number) }}
      className={ROW}
      data-proposal={proposal.number}
    >
      {content}
    </Link>
  );
}

/**
 * A proposal without a change summary (files that change no element and no value scale, or a
 * commit of files stored by an older version): what the list's columns know about it, the origin,
 * then the departments it
 * changes and "Katalog".
 */
function Facts(props: {
  readonly proposal: ProposalListItem;
  readonly departmentName: (key: string) => string;
}) {
  const { t } = useTranslation();
  const { proposal } = props;
  const changes = [
    ...proposal.departments.map(props.departmentName),
    ...(proposal.touchesCatalog ? [t("proposals.list.catalog")] : []),
  ];
  return changes.length === 0
    ? t(originLabel(proposal))
    : `${t(originLabel(proposal))} · ${changes.join(", ")}`;
}
