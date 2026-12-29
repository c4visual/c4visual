import { WritableRef } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { localReviewCount } from "../proposals/local-elements";
import { ReviewTabs } from "../proposals/review-tabs";
import { useCompiled } from "../views/compiled";
import { PanelMessage } from "../views/ui/panel";
import { seesExpertsWaiting } from "./queries";
import { WaitingPanel } from "./waiting-panel";

/**
 * „Prüfung“, tab „Zu erledigen“ (`/r/$ref/review/waiting`, #573): the documents about systems and those of departments without a
 * KeyUser, for Experts and admins, with the document proposals whose conflict they resolve.
 */
export function WaitingPage(props: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const { currentRef } = props;
  const knowledge = useAreas(currentRef).isOn("knowledge");
  const session = useSession().data;
  const compiled = useCompiled(currentRef).data;
  const sees = seesExpertsWaiting(session);
  const message = !sees
    ? t("waiting.page.role")
    : !WritableRef.safeParse(currentRef).success
      ? t("waiting.page.version")
      : undefined;
  return (
    <>
      <PageHeader
        eyebrow={t("proposals.page.eyebrow")}
        documentTitle={t("waiting.title")}
        title={t("proposals.page.title")}
        subtitle={t(knowledge ? "waiting.page.subtitle" : "waiting.page.subtitleWithoutKnowledge")}
      />
      <div className="flex flex-col gap-4">
        <ReviewTabs
          currentRef={currentRef}
          active="waiting"
          proposals={undefined}
          local={
            compiled === undefined
              ? undefined
              : { count: localReviewCount(compiled.model, compiled.diagnostics) }
          }
        />
        {message !== undefined ? (
          <div className="rounded-xl border border-border bg-surface">
            <PanelMessage>{message}</PanelMessage>
          </div>
        ) : (
          <WaitingPanel
            currentRef={currentRef}
            scope="experts"
            model={compiled?.model}
            commit={compiled?.commit}
          />
        )}
      </div>
    </>
  );
}
