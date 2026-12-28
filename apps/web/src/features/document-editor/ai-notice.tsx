/**
 * What goes to the provider of the AI, before it goes (#577, #578): the caller names what is sent and what is left out; that
 * counting sends the content already, that the provider keeps requests, and the guide are always said. The person confirms it
 * each time.
 */
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { aiDataGuide } from "../../lib/help";
import { Panel } from "../views/ui/panel";

export function AiNotice(props: {
  /** Each part in words, without a full stop. */
  readonly sent: readonly string[];
  readonly leftOut?: readonly { readonly what: string; readonly why: string }[];
  /** What the person says with the box. */
  readonly confirm: string;
  readonly confirmed: boolean;
  readonly disabled?: boolean;
  readonly onConfirm: (confirmed: boolean) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { leftOut = [] } = props;
  return (
    <Panel
      title={t("documents.aiDraft.notice.title")}
      bodyClassName="flex flex-col gap-3 px-[18px] py-4 text-sm"
    >
      <div id={id} className="flex flex-col gap-3">
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5" data-ai-sent="">
          {props.sent.map((part) => (
            <li key={part}>{part}</li>
          ))}
        </ul>
        {leftOut.length > 0 && (
          <div>
            <p className="m-0 mb-1">{t("documents.aiDraft.notice.leftOut")}</p>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5" data-ai-left-out="">
              {leftOut.map(({ what, why }) => (
                <li key={what}>
                  {what}: {why}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="m-0 text-text-2">
          {t("documents.aiDraft.notice.count")} {t("documents.aiDraft.notice.kept")}{" "}
          <a href={aiDataGuide(locale)} target="_blank" rel="noopener noreferrer">
            {t("documents.aiDraft.notice.guide")}
          </a>
        </p>
      </div>
      <label className="flex min-h-10 items-start gap-2.5 border-border border-t pt-3">
        <input
          type="checkbox"
          className="mt-1"
          checked={props.confirmed}
          disabled={props.disabled}
          aria-describedby={id}
          onChange={(event) => props.onConfirm(event.currentTarget.checked)}
        />
        <span>{props.confirm}</span>
      </label>
    </Panel>
  );
}
