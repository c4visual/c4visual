import {
  type AiConnectionCheckResponse,
  AiSettings,
  type AiSettingsResponse,
  type AiUseSwitch,
  type UpdateAiSettingsRequest,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { orUnknown } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { isForbidden } from "../../lib/auth";
import { docsUrl } from "../../lib/help";
import { DEFAULT_REF } from "../../lib/refs";
import { formatDateTime } from "../account/api-tokens";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { Chip, Panel } from "../views/ui/panel";
import { AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import {
  type FieldErrors,
  rebaseSettingsDraft,
  type SettingsDraft,
  settingsDraft,
  settingsRequest,
} from "./ai-settings";
import { aiSettingsQuery, useCheckAiConnection, useUpdateAiSettings } from "./ai-settings-query";
import { AiUseSwitches, OFFERED_AI_USES } from "./ai-uses";
import { InterviewBriefingSection } from "./interview-briefing-section";
import { RecommendedModel } from "./recommended-model";
import { lookUpDepartment } from "./role-mappings";
import { useMainDepartments } from "./role-mappings-page";

// The installed admin guide in the reader's language: key setup and what is sent, with literals
// so that scripts/docs.test.mjs checks each literal path/anchor against the guide.
const keyGuide = (locale: Locale) =>
  docsUrl(
    locale === "de" ? "de/operate/ai-assistant#einrichten" : "operate/ai-assistant#set-it-up",
  );
const dataGuide = (locale: Locale) =>
  docsUrl(
    locale === "de"
      ? "de/operate/ai-assistant#was-an-anthropic-gesendet-wird"
      : "operate/ai-assistant#what-is-sent-to-anthropic",
  );
const FIXED_RETENTION = [
  "activeInactivityDays",
  "pausedInactivityDays",
  "activeAbsoluteExpiryDays",
  "pausedAbsoluteExpiryDays",
  "cancelledCleanupDays",
  "expiredCleanupDays",
  "abandonedCleanupDays",
] as const;
export function AiSettingsPage() {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const query = useQuery({ ...aiSettingsQuery, enabled: admin });
  const [saveForbidden, setSaveForbidden] = useState(false);
  const markForbidden = useCallback(() => setSaveForbidden(true), []);
  const forbidden = isForbidden(query.error) || saveForbidden;
  useReloadSessionWhenForbidden(forbidden);
  return (
    <AdminPage
      title={t("admin.aiSettings.title")}
      subtitle={t("admin.aiSettings.subtitle")}
      forbidden={forbidden}
    >
      {/* Once loaded, the form stays: a failed background reload keeps the draft and says so. */}
      {query.data !== undefined ? (
        <>
          {query.isError && (
            <div className="flex flex-col items-start gap-3">
              <p role="alert">{t("admin.aiSettings.reloadError")}</p>
              <Button onClick={() => void query.refetch()}>{t("admin.aiSettings.retry")}</Button>
            </div>
          )}
          <RecommendedModel data={query.data} onForbidden={markForbidden} />
          <SettingsForm data={query.data} onForbidden={() => setSaveForbidden(true)} />
        </>
      ) : query.isError ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert">{t("admin.aiSettings.loadError")}</p>
          <Button onClick={() => void query.refetch()}>{t("admin.aiSettings.retry")}</Button>
        </div>
      ) : (
        <p role="status">{t("admin.aiSettings.loading")}</p>
      )}
      <InterviewBriefingSection onForbidden={markForbidden} />
    </AdminPage>
  );
}
function SettingsForm({
  data,
  onForbidden,
}: {
  readonly data: AiSettingsResponse;
  readonly onForbidden: () => void;
}) {
  const { t, i18n } = useTranslation();
  // Their numbers stay as they are and are sent along; nobody has to look at them.
  const hasStreams = useAreas(DEFAULT_REF).isOn("valueStreams");
  const [draft, setDraft] = useState(() => settingsDraft(data.settings));
  // The saved settings the draft starts from. When they change (a reload, a retry after a failed
  // one, another admin's save), untouched fields follow, so a save never writes old values back.
  const [loaded, setLoaded] = useState(data.settings);
  if (loaded !== data.settings) {
    setLoaded(data.settings);
    setDraft((old) => rebaseSettingsDraft(old, loaded, data.settings));
  }
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saved, setSaved] = useState(false);
  // „KI-Assistent deaktivieren?“ is open. It holds no copy of the request: confirming builds it
  // from the draft then, which a reload meanwhile may have brought up to date.
  const [confirming, setConfirming] = useState(false);
  const mutation = useUpdateAiSettings();
  // "Verbindung prüfen": the last answer for the model it checked, or that the check
  // itself did not run. Shown until the next check; nothing of it is saved.
  const check = useCheckAiConnection();
  const [checked, setChecked] = useState<
    | { readonly answer: AiConnectionCheckResponse; readonly model: string }
    | { readonly answer?: never }
  >();
  const { locale } = useLocale();
  // The near-limit table names each department as `main` does, else by its id.
  const departments = useMainDepartments((data.interviewsNearLimit?.length ?? 0) > 0);
  const departmentName = (key: string) => {
    const id = key.replace(/^org:/, "");
    const found = lookUpDepartment(departments, id);
    return found.kind === "known" ? found.name : id;
  };
  const prefix = useId();
  const saveButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const focusErrors = useRef(false);
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  useEffect(() => {
    if (!focusErrors.current || !Object.values(errors).some(Boolean)) return;
    focusErrors.current = false;
    form.current?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
  }, [errors]);
  function change<K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) {
    setDraft((old) => ({ ...old, [key]: value }));
    setErrors((old) => ({ ...old, [key]: undefined }));
    setSaved(false);
    mutation.reset();
  }
  async function save(body: UpdateAiSettingsRequest) {
    try {
      const result = await mutation.mutateAsync(body);
      setDraft(settingsDraft(result.settings));
      setSaved(true);
      setConfirming(false);
    } catch (error) {
      if (isForbidden(error)) onForbidden();
    }
  }
  /** Checks the model in the form, saved or not, with the saved effort. */
  async function checkConnection() {
    if (check.isPending) return;
    if (!AiSettings.shape.model.safeParse(draft.model).success) {
      focusErrors.current = true;
      setErrors((old) => ({ ...old, model: "model" }));
      return;
    }
    const model = draft.model;
    try {
      const answer = await check.mutateAsync({ model, effort: data.settings.effort });
      setChecked({ answer, model });
    } catch (error) {
      if (isForbidden(error)) onForbidden();
      else setChecked({});
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending || confirming) return;
    const result = settingsRequest(data.settings, draft);
    if (result.errors) {
      focusErrors.current = true;
      setErrors(result.errors);
      setSaved(false);
      return;
    }
    if (data.settings.enabled && !result.settings.enabled) setConfirming(true);
    else void save(result.settings);
  }
  /** „Deaktivieren“: the request from the draft and the saved settings as they are now. */
  function confirmDisable() {
    const result = settingsRequest(data.settings, draft);
    if (result.errors) {
      setConfirming(false);
      focusErrors.current = true;
      setErrors(result.errors);
      return;
    }
    void save(result.settings);
  }
  function field(key: Exclude<keyof SettingsDraft, "enabled" | AiUseSwitch>) {
    const error = errors[key];
    const id = `${prefix}-${key}`;
    return (
      <label className="flex min-w-0 flex-col gap-1.5" key={key} htmlFor={id}>
        <span className={LABEL}>{t(`admin.aiSettings.fields.${key}`)}</span>
        <input
          id={id}
          type={key === "model" ? "text" : "number"}
          min={key === "model" ? undefined : 1}
          max={key === "model" ? undefined : key.endsWith("Days") ? 3650 : 1_000_000_000}
          step={key === "model" ? undefined : 1}
          value={draft[key]}
          onChange={(event) => change(key, event.currentTarget.value)}
          disabled={mutation.isPending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={fieldClass(error, "min-h-10 px-3")}
        />
        <FieldError
          id={`${id}-error`}
          text={
            error &&
            t(`admin.aiSettings.errors.${error}`, { allowance: data.settings.maxOutputTokens })
          }
        />
      </label>
    );
  }
  return (
    <>
      <form ref={form} onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-4">
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <Panel
            title={t("admin.aiSettings.configuration")}
            bodyClassName="flex flex-col gap-4 p-[18px]"
          >
            {/* The saved state, from the server's last answer: after "Deaktivieren" it reads
                "Ausgeschaltet" until a save turns it on again, whatever the box shows meanwhile. */}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Chip tone={data.settings.enabled ? "ok" : "neutral"}>
                {t(
                  data.settings.enabled
                    ? "admin.aiSettings.enabledState.on"
                    : "admin.aiSettings.enabledState.off",
                )}
              </Chip>
              <span className="text-text-2">
                {t(
                  data.settings.enabled
                    ? "admin.aiSettings.enabledState.onHint"
                    : "admin.aiSettings.enabledState.offHint",
                )}
              </span>
            </div>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.enabled}
                disabled={
                  mutation.isPending ||
                  (!data.keyConfigured && !draft.enabled && !data.settings.enabled)
                }
                onChange={(event) => change("enabled", event.currentTarget.checked)}
              />
              {t("admin.aiSettings.enable")}
            </label>
            {!data.keyConfigured && (
              <p className="text-sm text-text-2">{t("admin.aiSettings.missingKey")}</p>
            )}
            <AiUseSwitches draft={draft} pending={mutation.isPending} onChange={change} />
            {field("model")}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("interviewTokenLimit")}
              {field("monthlyTokenLimit")}
            </div>
            <p className="text-sm text-text-2">{t("admin.aiSettings.limitsHint")}</p>
            {hasStreams && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  {field("reportTokenLimit")}
                  {field("reportMonthlyTokenLimit")}
                </div>
                <p className="text-sm text-text-2">{t("admin.aiSettings.reportLimitsHint")}</p>
              </>
            )}
            {OFFERED_AI_USES.includes("documentDraftsEnabled") && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  {field("draftTokenLimit")}
                  {field("draftMonthlyTokenLimit")}
                </div>
                <p className="text-sm text-text-2">{t("admin.aiSettings.draftLimitsHint")}</p>
              </>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                ref={saveButton}
                type="submit"
                variant="primary"
                disabled={mutation.isPending}
              >
                {t(mutation.isPending ? "admin.aiSettings.saving" : "admin.aiSettings.save")}
              </Button>
              <span role="status" className="text-sm text-text-2">
                {saved ? t("admin.aiSettings.saved") : ""}
              </span>
            </div>
            {mutation.isError && !confirming && (
              <p role="alert" className="text-sm text-error-text">
                {t(orUnknown(mutation.error, "admin.aiSettings.saveError"))}
              </p>
            )}
          </Panel>
          <Panel
            title={t("admin.aiSettings.key")}
            bodyClassName="flex flex-col items-start gap-4 p-[18px] text-sm"
          >
            <Chip>
              {t(
                data.keyConfigured ? "admin.aiSettings.keyPresent" : "admin.aiSettings.keyMissing",
              )}
            </Chip>
            <p className="text-text-2">{t("admin.aiSettings.keyHelp")}</p>
            <div className="flex flex-col items-start">
              <div className="flex flex-wrap items-center gap-3">
                <Button asChild>
                  <a href={keyGuide(locale)} target="_blank" rel="noopener noreferrer">
                    {t("admin.aiSettings.guide")}
                  </a>
                </Button>
                <Button disabled={check.isPending} onClick={() => void checkConnection()}>
                  {t(
                    check.isPending
                      ? "admin.aiSettings.check.pending"
                      : "admin.aiSettings.check.action",
                  )}
                </Button>
              </div>
              {/* Always in the page, so that an answer is announced when it arrives. */}
              <div role="status">
                {checked !== undefined && !check.isPending && (
                  <div className="mt-4 flex flex-col items-start gap-2">
                    <Chip>
                      {checked.answer === undefined
                        ? t("admin.aiSettings.check.failedChip")
                        : t(`admin.aiSettings.check.outcome.${checked.answer.outcome}.chip`)}
                    </Chip>
                    <p className="text-text-2">
                      {checked.answer === undefined
                        ? t("admin.aiSettings.check.failed")
                        : t(`admin.aiSettings.check.outcome.${checked.answer.outcome}.text`, {
                            model: checked.answer.model ?? checked.model,
                            count: checked.answer.retryAfterSeconds ?? 0,
                          })}
                    </p>
                  </div>
                )}
              </div>
            </div>
            <p className="text-text-2">{t("admin.aiSettings.check.hint")}</p>
            <p className="text-text-2">{t("admin.aiSettings.keyHint")}</p>
          </Panel>
        </div>
        <Panel
          title={t("admin.aiSettings.usage")}
          bodyClassName="flex flex-col gap-3 p-[18px] text-sm"
        >
          <p>{t("admin.aiSettings.month", { month: data.usage.month })}</p>
          <dl className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ["consumed", data.usage.consumedTokens],
                ["reserved", data.usage.reservedTokens],
                ["monthlyLimit", data.settings.monthlyTokenLimit],
              ] as const
            ).map(([key, value]) => (
              <div key={key}>
                <dt className="text-text-2">{t(`admin.aiSettings.${key}`)}</dt>
                <dd className="font-semibold">{number.format(value)}</dd>
              </div>
            ))}
          </dl>
          {data.lastFailure && (
            <div className="flex flex-col items-start gap-2">
              <p className="flex flex-wrap items-center gap-2">
                <span>{t("admin.aiSettings.lastFailure")}</span>
                <Chip>{t(`admin.aiSettings.check.outcome.${data.lastFailure.reason}.chip`)}</Chip>
                <time dateTime={data.lastFailure.at}>
                  {formatDateTime(locale, data.lastFailure.at)}
                </time>
              </p>
              <p className="text-text-2">{t("admin.aiSettings.lastFailureHint")}</p>
            </div>
          )}
          {hasStreams && data.usage.reportConsumedTokens !== undefined && (
            <dl className="grid gap-3 sm:grid-cols-3" data-report-usage="">
              {(
                [
                  [
                    "reportUsed",
                    data.usage.reportConsumedTokens + (data.usage.reportReservedTokens ?? 0),
                  ],
                  ["reportMonthlyLimit", data.settings.reportMonthlyTokenLimit],
                ] as const
              ).map(([key, value]) => (
                <div key={key}>
                  <dt className="text-text-2">{t(`admin.aiSettings.${key}`)}</dt>
                  <dd className="font-semibold">{number.format(value)}</dd>
                </div>
              ))}
            </dl>
          )}
          {OFFERED_AI_USES.includes("documentDraftsEnabled") && (
            <dl className="grid gap-3 sm:grid-cols-3" data-draft-usage="">
              {(
                [
                  [
                    "draftUsed",
                    (data.usage.draftConsumedTokens ?? 0) + (data.usage.draftReservedTokens ?? 0),
                  ],
                  ["draftMonthlyLimit", data.settings.draftMonthlyTokenLimit],
                ] as const
              ).map(([key, value]) => (
                <div key={key}>
                  <dt className="text-text-2">{t(`admin.aiSettings.${key}`)}</dt>
                  <dd className="font-semibold">{number.format(value)}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="text-text-2">{t("admin.aiSettings.usageHint")}</p>
        </Panel>
        {(data.interviewsNearLimit?.length ?? 0) > 0 && (
          <Panel
            title={t("admin.aiSettings.nearLimit.title")}
            bodyClassName="flex flex-col gap-3 p-[18px] text-sm"
          >
            <p className="text-text-2">{t("admin.aiSettings.nearLimit.hint")}</p>
            <div className="overflow-x-auto overflow-y-hidden">
              <table className="w-full min-w-[480px] text-left">
                <thead className="text-text-2">
                  <tr>
                    {(["department", "participant", "status", "used"] as const).map((column) => (
                      <th key={column} scope="col" className="py-1 pr-3 font-normal">
                        {t(`admin.aiSettings.nearLimit.${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.interviewsNearLimit?.map((row) => (
                    <tr key={row.interviewId} className="border-border border-t">
                      <td className="py-1.5 pr-3">{departmentName(row.department)}</td>
                      <td className="py-1.5 pr-3">
                        {row.participant ?? t("admin.aiSettings.nearLimit.unknown")}
                      </td>
                      <td className="py-1.5 pr-3">{t(`interview.status.${row.status}`)}</td>
                      <td className="py-1.5 pr-3">
                        {row.blocked ? (
                          <Chip>{t("admin.aiSettings.nearLimit.blocked")}</Chip>
                        ) : (
                          t("admin.aiSettings.nearLimit.percent", {
                            percent: Math.min(
                              100,
                              Math.floor(
                                (row.usedTokens * 100) / data.settings.interviewTokenLimit,
                              ),
                            ),
                          })
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <Panel
            title={t("admin.aiSettings.dataNotice")}
            bodyClassName="flex flex-col gap-3 p-[18px] text-sm"
          >
            <p>{t("admin.aiSettings.provider", { provider: data.dataNotice.provider })}</p>
            <ul className="list-disc pl-5">
              {data.dataNotice.fields.map((field) => (
                <li key={field}>{t(`admin.aiSettings.dataFields.${field}`)}</li>
              ))}
            </ul>
            <a
              href={dataGuide(locale)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline"
            >
              {t("admin.aiSettings.dataGuide")}
            </a>
          </Panel>
          <Panel
            title={t("admin.aiSettings.retention")}
            bodyClassName="flex flex-col gap-4 p-[18px]"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {field("invitationExpiryDays")}
              {field("closedProposalTranscriptDays")}
            </div>
            <p className="text-sm text-text-2">{t("admin.aiSettings.retentionHint")}</p>
          </Panel>
        </div>
        <Panel
          title={t("admin.aiSettings.deadlines")}
          bodyClassName="grid gap-4 p-[18px] sm:grid-cols-2"
        >
          {FIXED_RETENTION.map((key) => (
            <label key={key} className="flex min-w-0 flex-col gap-1.5" htmlFor={`${prefix}-${key}`}>
              <span className={LABEL}>{t(`admin.aiSettings.fields.${key}`)}</span>
              <input
                id={`${prefix}-${key}`}
                type="number"
                value={data.settings.retention[key]}
                readOnly
                className={fieldClass(undefined, "min-h-10 bg-surface-subtle px-3")}
              />
            </label>
          ))}
        </Panel>
      </form>
      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && !mutation.isPending) setConfirming(false);
        }}
      >
        <DialogContent
          className="w-[520px] p-[18px]"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            saveButton.current?.focus();
          }}
          onEscapeKeyDown={(event) => {
            if (mutation.isPending) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (mutation.isPending) event.preventDefault();
          }}
        >
          <DialogTitle>{t("admin.aiSettings.disableTitle")}</DialogTitle>
          <DialogDescription className="mt-3">
            {t("admin.aiSettings.disableDescription")}
          </DialogDescription>
          {mutation.isError && (
            <p role="alert" className="mt-3 text-sm text-error-text">
              {t(orUnknown(mutation.error, "admin.aiSettings.saveError"))}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button disabled={mutation.isPending} onClick={() => setConfirming(false)}>
              {t("admin.aiSettings.back")}
            </Button>
            <Button variant="primary" disabled={mutation.isPending} onClick={confirmDisable}>
              {t(mutation.isPending ? "admin.aiSettings.saving" : "admin.aiSettings.disable")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
