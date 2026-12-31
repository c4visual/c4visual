import {
  AI_CONNECTION_CHECK_INTERVAL_SECONDS,
  type AiConnectionCheckResponse,
  type AiSettingsResponse,
} from "@c4visual/api-contract";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { isForbidden } from "../../lib/auth";
import { ChangedMeanwhile, mayHaveComeIn, whySaveFailed } from "../../lib/changed-meanwhile";
import { Panel } from "../views/ui/panel";
import { useCheckAiConnection, useUpdateAiSettings } from "./ai-settings-query";

/**
 * „Neueres Modell empfohlen“: an install keeps its stored model over an upgrade, so its admins hear
 * of a new default here. The button checks the connection with the new model first and saves it
 * only when the provider accepts it; the form's unsaved changes stay as they are.
 */
export function RecommendedModel({
  data,
  onForbidden,
  onSwitching,
}: {
  readonly data: AiSettingsResponse;
  readonly onForbidden: () => void;
  /** Before it is saved: the form knows then whose choice it is. */
  readonly onSwitching: (model: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const check = useCheckAiConnection();
  const update = useUpdateAiSettings();
  const [refused, setRefused] = useState<AiConnectionCheckResponse>();
  const [failed, setFailed] = useState<"check" | "update">();
  const [switched, setSwitched] = useState<string>();
  const done = useRef<HTMLParagraphElement>(null);
  /** What the provider has accepted last, and when. */
  const accepted = useRef<{ readonly model: string; readonly effort: string; readonly at: number }>(
    undefined,
  );
  const recommended = data.recommendedModel;
  const finished =
    recommended === undefined && switched !== undefined && switched === data.settings.model;
  // The button goes with the notice: its focus moves to what it did.
  useEffect(() => {
    if (finished) done.current?.focus();
  }, [finished]);
  // Another admin has chosen one meanwhile: nothing was written over it.
  const chosen =
    failed === "update" && update.error instanceof ChangedMeanwhile
      ? data.settings.model
      : undefined;
  if (recommended === undefined && chosen !== undefined)
    return (
      <p role="alert" className="text-sm">
        {t("admin.aiSettings.recommended.chosen", { model: chosen })}
      </p>
    );
  if (recommended === undefined)
    return !finished ? null : (
      <p ref={done} role="status" tabIndex={-1} className="text-sm text-text-2">
        {t("admin.aiSettings.recommended.done", { model: switched })}
      </p>
    );
  const { model, providerRetentionDays } = recommended;
  const pending = check.isPending || update.isPending;
  async function change() {
    if (pending) return;
    setRefused(undefined);
    setFailed(undefined);
    const { effort } = data.settings;
    // The save after the check failed or got lost: the server would refuse to ask the provider again so soon, and the page would say that nothing was changed.
    const isChecked =
      accepted.current?.model === model &&
      accepted.current.effort === effort &&
      performance.now() - accepted.current.at < AI_CONNECTION_CHECK_INTERVAL_SECONDS * 1000;
    let step: typeof failed = "check";
    try {
      if (data.keyConfigured && !isChecked) {
        const answer = await check.mutateAsync({ model, effort });
        if (answer.outcome !== "ok") {
          setRefused(answer);
          return;
        }
        accepted.current = { model, effort, at: performance.now() };
      }
      step = "update";
      onSwitching(model);
      await update.mutateAsync({
        rest: () => ({ body: { ...data.settings, model, seen: data.settings } }),
      });
      setSwitched(model);
    } catch (error) {
      // It was not stored, and whoever chooses it later is somebody else. When nobody knows, it may be their own.
      if (!mayHaveComeIn(error)) onSwitching(undefined);
      // The page asks again, and says that it was switched once that is what is stored.
      else if (step === "update") setSwitched(model);
      if (isForbidden(error)) onForbidden();
      else setFailed(step);
    }
  }
  return (
    <Panel
      title={t("admin.aiSettings.recommended.title")}
      bodyClassName="flex flex-col items-start gap-3 p-[18px] text-sm"
    >
      <p>{t("admin.aiSettings.recommended.text", { model, current: data.settings.model })}</p>
      {providerRetentionDays !== undefined && (
        <p>
          {t("admin.aiSettings.recommended.retention", {
            provider: data.dataNotice.provider,
            count: providerRetentionDays,
          })}
        </p>
      )}
      <Button disabled={pending} onClick={() => void change()}>
        {t(
          pending ? "admin.aiSettings.recommended.pending" : "admin.aiSettings.recommended.action",
          { model },
        )}
      </Button>
      {/* Always in the page, so that an answer is announced when it arrives. */}
      <div role="status">
        {refused !== undefined && (
          <p>
            {t("admin.aiSettings.recommended.kept", { current: data.settings.model })}{" "}
            {t(`admin.aiSettings.check.outcome.${refused.outcome}.text`, {
              model,
              count: refused.retryAfterSeconds ?? 0,
            })}
          </p>
        )}
      </div>
      {failed !== undefined && (
        <p role="alert" className="text-error-text">
          {/* The check before it saves nothing. */}
          {chosen !== undefined
            ? t("admin.aiSettings.recommended.chosen", { model: chosen })
            : t(
                whySaveFailed(
                  failed === "update" ? update.error : null,
                  "admin.aiSettings.saveError",
                ),
              )}
        </p>
      )}
    </Panel>
  );
}
