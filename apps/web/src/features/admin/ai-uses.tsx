import type { AiUseSwitch } from "@c4visual/api-contract";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { SettingsDraft } from "./ai-settings";

/**
 * The AI uses the page offers a switch for, in this order. A use joins with its feature (#577:
 * `documentDraftsEnabled`; #579: `processDraftsEnabled`), so no admin turns on what is not there.
 */
export const OFFERED_AI_USES: readonly AiUseSwitch[] = [
  "documentDraftsEnabled",
  "processDraftsEnabled",
];

/**
 * The switches of the single AI uses below the main one. While the main switch in the form is off
 * they cannot be changed and say why; they keep what is stored, and it has no effect until then.
 */
export function AiUseSwitches({
  draft,
  pending,
  onChange,
  offered = OFFERED_AI_USES,
}: {
  readonly draft: Pick<SettingsDraft, "enabled" | AiUseSwitch>;
  readonly pending: boolean;
  readonly onChange: (use: AiUseSwitch, on: boolean) => void;
  readonly offered?: readonly AiUseSwitch[];
}) {
  const { t } = useTranslation();
  const prefix = useId();
  if (offered.length === 0) return null;
  const reason = `${prefix}-reason`;
  return (
    <fieldset className="flex flex-col gap-2 border-border border-l pl-4">
      <legend className="sr-only">{t("admin.aiSettings.uses.title")}</legend>
      {!draft.enabled && (
        <p id={reason} className="text-sm text-text-2">
          {t("admin.aiSettings.uses.mainOff")}
        </p>
      )}
      {offered.map((use) => {
        const hint = `${prefix}-${use}`;
        return (
          <div key={use} className="flex flex-col">
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft[use]}
                disabled={pending || !draft.enabled}
                aria-describedby={draft.enabled ? hint : `${reason} ${hint}`}
                onChange={(event) => onChange(use, event.currentTarget.checked)}
              />
              {t(`admin.aiSettings.uses.${use}.label`)}
            </label>
            <p id={hint} className="text-sm text-text-2">
              {t(`admin.aiSettings.uses.${use}.hint`)}
            </p>
          </div>
        );
      })}
    </fieldset>
  );
}
