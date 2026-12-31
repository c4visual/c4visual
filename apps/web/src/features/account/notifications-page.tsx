import { ROUTES, roleAllows } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { orUnknown, useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { DEFAULT_REF } from "../../lib/refs";
import { userPreferencesQuery } from "../../preferences/audience";
import {
  type MailSwitch,
  mailSwitchOn,
  myMailQuery,
  useSetMailSwitch,
} from "./notifications-query";

/**
 * `/account/notifications` (ADR-0036): the caller's own mail switches, one per kind:
 * "Prüfanfragen" (KeyUsers, Experts and admins: what waits for a decision, and the weekly summary) and "Aktivität zu meinen
 * Vorschlägen". Built from the parts of the API token page (docs/design/README.md "API-Tokens":
 * the page header, one panel with a header row, the status line above its body) and the checkbox
 * row of the interview settings. A switch is on unless the user turned it off, and a change is
 * stored at once with the user's other preferences. While the server sends no mails, or the
 * account has no address, the page says so instead. An account without a role gets mail only
 * about a Rückfrage on its interview's proposal, and only with the consent beside the data notice
 * (ADR-0036): without it the page says that no mail was agreed instead of showing a switch.
 */
export function NotificationsPage() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const hasStreams = useAreas(DEFAULT_REF).isOn("valueStreams");
  const userId = session?.user.id ?? "";
  const mail = useQuery(myMailQuery);
  const preferences = useQuery({ ...userPreferencesQuery(userId), enabled: userId !== "" });
  const save = useSetMailSwitch(userId);
  const [status, setStatus] = useState("");
  const headingId = useId();
  const name = session?.user.displayName ?? session?.user.id ?? "";
  // Whoever may decide on a proposal: Experts and admins, and KeyUsers on their documents (ADR-0051).
  const reviewer = roleAllows(ROUTES.mergeProposal.role, session?.role);
  const roleless = session !== undefined && session.role === null;

  const change = (key: MailSwitch, on: boolean) => {
    setStatus("");
    save.mutate(
      { key, on },
      {
        onSuccess: () => setStatus(t("account.notifications.saved")),
        onError: (error) => setStatus(t(orUnknown(error, "account.notifications.saveError"))),
      },
    );
  };

  let body: ReactNode;
  if (mail.isPending || preferences.isPending) {
    body = (
      <p role="status" className="px-[18px] py-6 text-[13px] text-text-muted">
        {t("account.notifications.loading")}
      </p>
    );
  } else if (mail.isError || preferences.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="alert" className="text-sm text-text-3">
          {t("account.notifications.loadError")}
        </p>
        <Button
          onClick={() => {
            void mail.refetch();
            void preferences.refetch();
          }}
        >
          {t("account.notifications.retry")}
        </Button>
      </div>
    );
  } else if (!mail.data.configured) {
    body = <p className="px-[18px] py-6 text-sm text-text-3">{t("account.notifications.off")}</p>;
  } else if (roleless && !mail.data.interviewConsent) {
    body = (
      <p className="px-[18px] py-6 text-sm text-text-3">{t("account.notifications.noConsent")}</p>
    );
  } else {
    body = (
      <div className="flex flex-col gap-4 p-[18px] text-sm">
        <p className="text-text-2">
          {mail.data.address === null ? (
            t("account.notifications.noAddress")
          ) : (
            <Trans
              i18nKey="account.notifications.address"
              values={{ address: mail.data.address }}
              components={{ b: <b className="text-text" /> }}
            />
          )}
        </p>
        <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
          <legend className="mb-2 p-0 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
            {t("account.notifications.group")}
          </legend>
          {reviewer && (
            <Switch
              label={t("account.notifications.review")}
              hint={t("account.notifications.reviewHint")}
              checked={mailSwitchOn(preferences.data, "mailReview")}
              disabled={save.isPending}
              onChange={(on) => change("mailReview", on)}
            />
          )}
          <Switch
            label={t("account.notifications.activity")}
            // Without a role the server sends only the Rückfrage on the interview's proposal.
            hint={
              roleless
                ? t("account.notifications.activityHintInterview")
                : t(
                    hasStreams
                      ? "account.notifications.activityHint"
                      : "account.notifications.activityHintNoReports",
                  )
            }
            checked={mailSwitchOn(preferences.data, "mailActivity")}
            disabled={save.isPending}
            onChange={(on) => change("mailActivity", on)}
          />
        </fieldset>
        <p className="text-[13px] text-text-2">{t("account.notifications.hint")}</p>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={t("account.eyebrow", { name })}
        title={t("account.notifications.title")}
        subtitle={t("account.notifications.subtitle")}
      />
      <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
          <h2 id={headingId} className="font-semibold text-base">
            {t("account.notifications.panel")}
          </h2>
        </div>
        {/* A stored change is announced here, above the switches. */}
        <p
          role="status"
          className={
            status === ""
              ? "px-[18px] text-[13px] text-text-2"
              : "px-[18px] pt-3 text-[13px] text-text-2"
          }
        >
          {status}
        </p>
        {body}
      </section>
    </>
  );
}

/** One switch: a checkbox with its name and, below it, what it covers. */
function Switch(props: {
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  const hintId = useId();
  return (
    <div className="flex flex-col gap-0.5">
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={props.checked}
          disabled={props.disabled}
          aria-describedby={hintId}
          onChange={(event) => props.onChange(event.currentTarget.checked)}
        />
        {props.label}
      </label>
      <p id={hintId} className="pl-[22px] text-[13px] text-text-2">
        {props.hint}
      </p>
    </div>
  );
}
