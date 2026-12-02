import { type ProposalRedactableField, ROUTES } from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { callApi, useSession } from "../../lib/api";
import { LINK_BUTTON, useFocusOnMount } from "./proposal-conversation-panel";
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
 * proposal's detail and every list reload; the review does not change. The focus follows the
 * steps: "Schwärzen" when the question opens, its text's link after "Abbrechen", the first text
 * left once the redaction reloaded (the closing note when none is left).
 */
export function RedactLine(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const session = useSession().data;
  const queryClient = useQueryClient();
  const { proposal } = props.context;
  const [field, setField] = useState<ProposalRedactableField | null>(null);
  const fields = redactableFields(proposal);
  const left = fields.join(" ");
  const line = useRef<HTMLDivElement>(null);
  // Where the focus goes once the question closed: a text's link, or, once the reloaded detail
  // no longer offers the redacted text, the first link left (else the closing note, found
  // before the line goes).
  const focusBack = useRef<
    | { readonly to: ProposalRedactableField }
    | {
        readonly to: "first";
        readonly redacted: ProposalRedactableField;
        readonly note: HTMLElement | null;
      }
    | null
  >(null);
  useEffect(() => {
    const back = focusBack.current;
    if (field !== null || back === null) return;
    if (back.to === "first" && left.split(" ").includes(back.redacted)) return;
    focusBack.current = null;
    const links = line.current?.querySelectorAll<HTMLButtonElement>("button[data-redact-field]");
    const link =
      back.to === "first"
        ? links?.[0]
        : [...(links ?? [])].find((each) => each.dataset.redactField === back.to);
    (link ?? (back.to === "first" ? back.note : undefined))?.focus();
  }, [field, left]);
  const redact = useMutation({
    mutationFn: (chosen: ProposalRedactableField) =>
      callApi(ROUTES.redactProposal, {
        params: { number: proposal.number },
        body: { fields: [chosen] },
      }),
    // The question stays until the detail reloaded, so the focus lands on a link that stays.
    onSettled: async (_data, error, chosen) => {
      await queryClient.invalidateQueries({
        queryKey: PROPOSALS_QUERY_KEY,
        predicate: (query) =>
          !(query.queryKey[1] === proposal.number && query.queryKey[2] === "review"),
      });
      if (error !== null) return;
      focusBack.current = {
        to: "first",
        redacted: chosen,
        note: line.current?.closest<HTMLElement>("[data-closed-note]") ?? null,
      };
      setField(null);
    },
  });
  const close = (back: ProposalRedactableField) => {
    focusBack.current = { to: back };
    setField(null);
  };
  if (!canRedact(session, proposal)) return null;
  if (field === null && fields.length === 0) return null;
  return (
    <div ref={line} className="flex flex-col gap-1" data-redact>
      {field === null ? (
        <span className="text-text-muted text-xs">
          {t("proposals.redact.label")}{" "}
          {fields.map((each, index) => (
            <Fragment key={each}>
              {index > 0 && " · "}
              <button
                type="button"
                className={LINK_BUTTON}
                data-redact-field={each}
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
        <RedactQuestion
          field={field}
          pending={redact.isPending}
          onRedact={() => redact.mutate(field)}
          onCancel={() => close(field)}
        />
      )}
      {redact.isError && (
        <p role="alert" className="text-[13px] text-error-text leading-[19px]">
          {t(redactErrorKey(redact.error))}
        </p>
      )}
    </div>
  );
}

/** "Titel schwärzen? … Schwärzen · Abbrechen"; "Schwärzen" takes the focus when it opens. */
function RedactQuestion(props: {
  readonly field: ProposalRedactableField;
  readonly pending: boolean;
  readonly onRedact: () => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const first = useRef<HTMLButtonElement>(null);
  useFocusOnMount(first);
  return (
    <span className="text-text-2 text-xs">
      {t(CONFIRM_KEYS[props.field])} {t("proposals.redact.hint")}{" "}
      <button
        ref={first}
        type="button"
        className={LINK_BUTTON}
        disabled={props.pending}
        onClick={props.onRedact}
      >
        {t("proposals.redact.submit")}
      </button>
      {" · "}
      <button type="button" className={LINK_BUTTON} onClick={props.onCancel}>
        {t("proposals.redact.cancel")}
      </button>
    </span>
  );
}
