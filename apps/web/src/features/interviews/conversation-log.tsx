import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useFollowLog } from "./use-follow-log";

/**
 * The interview's scrolled conversation (`role="log"`, its live announcements unchanged: the
 * composer's polite status line speaks for a running answer). It follows the newest content while
 * a reply streams, when a message arrives and after the person sends an answer; scrolled up to
 * read, it stays and offers "Zu neuen Nachrichten" ("Jump to latest").
 */
export function ConversationLog(props: {
  readonly label: string;
  /** Anything whose change means new content at the end. */
  readonly change: unknown;
  /** True while this tab's answer is being sent and answered: the log follows from its start. */
  readonly sent: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const log = useRef<HTMLDivElement>(null);
  const { behind, follow, jump } = useFollowLog(log, props.change);
  useEffect(() => {
    if (props.sent) follow();
  }, [props.sent, follow]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={log}
        role="log"
        aria-label={props.label}
        aria-live="off"
        className="min-h-0 flex-1 space-y-4 overflow-y-auto p-[18px]"
      >
        {props.children}
      </div>
      {behind && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <Button className="pointer-events-auto shadow-md" onClick={jump}>
            {t("interview.chat.jumpToLatest")}
          </Button>
        </div>
      )}
    </div>
  );
}
