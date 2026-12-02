import { type ProposalRedactableField, ROUTES } from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { callApi, useSession } from "../../lib/api";
import { LINK_BUTTON } from "./proposal-conversation-panel";
import { canRedact, redactableFields, redactErrorKey } from "./proposal-redact";
import type { ProposalReviewContext } from "./proposal-review-page";
import { PROPOSALS_QUERY_KEY } from "./queries";

// "Schwärzen" on a closed proposal's review page: an
// admin replaces the title, the description or the decline reason with the fixed redacted text,
// for a data-protection request. The look is the Gespräch's comment delete: a 12px line of text
// links under the closing note, then the one-line question "Titel schwärzen? … Schwärzen ·
// Abbrechen" in its place.

const ACTION_KEYS = {
  title: "proposals.redact.field.title",
  description: "proposals.redact.field.description",
  reason: "proposals.redact.field.reason",
} as const satisfies Record<ProposalRedactableField, string>;

const ACTION_LABELS = {
  title: "proposals.redact.action.title",
  description: "proposals.redact.action.description",
  reason: "proposals.redact.action.reason",
} as const satisfies Record<ProposalRedactableField, string>;

const CONFIRM_KEYS = {
  title: "proposals.redact.confirm.title",
  description: "proposals.redact.confirm.description",
  reason: "proposals.redact.confirm.reason",
} as const satisfies Record<ProposalRedactableField, string>;

/**
 * The closing note's line for admins: "Personenbezogene Daten schwärzen: Titel · Beschreibung ·
 * Begründung" (only the texts that have text and are not redacted yet; nothing once none is
 * left), and after a click the question with "Schwärzen · Abbrechen". After the redaction the
 * proposal's detail and every list reload; the review does not change.
 */
export function RedactLine(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const session = useSession().data;
  const queryClient = useQueryClient();
  const { proposal } = props.context;
  const [field, setField] = useState<ProposalRedactableField | null>(null);
  const redact = useMutation({
    mutationFn: (chosen: ProposalRedactableField) =>
      callApi(ROUTES.redactProposal, {
        params: { number: proposal.number },
        body: { fields: [chosen] },
      }),
    onSuccess: () => setField(null),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: PROPOSALS_QUERY_KEY,
        predicate: (query) =>
          !(query.queryKey[1] === proposal.number && query.queryKey[2] === "review"),
      }),
  });
  if (!canRedact(session, proposal)) return null;
  const fields = redactableFields(proposal);
  if (field === null && fields.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-redact>
      {field === null ? (
        <span className="text-text-muted text-xs">
          {t("proposals.redact.label")}{" "}
          {fields.map((each, index) => (
            <Fragment key={each}>
              {index > 0 && " · "}
              <button
                type="button"
                className={LINK_BUTTON}
                aria-label={t(ACTION_LABELS[each])}
                onClick={() => {
                  redact.reset();
                  setField(each);
                }}
              >
                {t(ACTION_KEYS[each])}
              </button>
            </Fragment>
          ))}
        </span>
      ) : (
        <span className="text-text-2 text-xs">
          {t(CONFIRM_KEYS[field])} {t("proposals.redact.hint")}{" "}
          <button
            type="button"
            className={LINK_BUTTON}
            disabled={redact.isPending}
            onClick={() => redact.mutate(field)}
          >
            {t("proposals.redact.submit")}
          </button>
          {" · "}
          <button type="button" className={LINK_BUTTON} onClick={() => setField(null)}>
            {t("proposals.redact.cancel")}
          </button>
        </span>
      )}
      {redact.isError && (
        <p role="alert" className="text-[13px] text-error-text leading-[19px]">
          {t(redactErrorKey(redact.error))}
        </p>
      )}
    </div>
  );
}
