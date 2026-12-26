import type { DocumentLinkResponse } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { StatusPanel } from "../../components/shell/status-page";
import { Button } from "../../components/ui/button";
import { DEFAULT_REF } from "../../lib/refs";
import { documentLinkQuery } from "./queries";

/**
 * What a printed code opens (`/d/$key?scenario=…`, #559): today's document on `main`, else in the scenario it was
 * printed from, else a plain message. It has no content of its own, so codes on paper stay good when the page's
 * address changes one day.
 */
export function DocumentLinkPage(props: {
  readonly documentKey: DocumentKey | undefined;
  readonly scenario: string | undefined;
}) {
  const { t } = useTranslation();
  const key = props.documentKey;
  if (key === undefined) return <Gone scenario={props.scenario} />;
  return (
    <Found documentKey={key} scenario={props.scenario} loading={t("documents.text.loading")} />
  );
}

function Found(props: {
  readonly documentKey: DocumentKey;
  readonly scenario: string | undefined;
  readonly loading: string;
}) {
  const { t } = useTranslation();
  const places = useQuery(documentLinkQuery(props.documentKey, props.scenario));
  if (places.isError) {
    return (
      <StatusPanel title={t("shell.error.title")} description={t("shell.error.description")}>
        <Button onClick={() => void places.refetch()}>{t("shell.error.reload")}</Button>
      </StatusPanel>
    );
  }
  if (places.data === undefined || places.isFetching) {
    return (
      <p role="status" className="p-8 text-sm text-text-muted">
        {props.loading}
      </p>
    );
  }
  const { main, scenario }: DocumentLinkResponse = places.data;
  const place = main ?? scenario;
  if (place === null) return <Gone scenario={props.scenario} />;
  return (
    <Navigate
      to="/r/$ref/e/documents/$key"
      params={{ ref: place.ref, key: place.document }}
      search={{ scenario: place === main ? props.scenario : undefined }}
      replace
    />
  );
}

function Gone({ scenario }: { readonly scenario: string | undefined }) {
  const { t } = useTranslation();
  return (
    <StatusPanel
      title={t("documents.gone.title")}
      description={
        scenario === undefined
          ? t("documents.gone.description")
          : t("documents.gone.descriptionScenario", { name: scenario })
      }
    >
      <Button asChild>
        <Link to="/r/$ref/landscape" params={{ ref: DEFAULT_REF }} className="no-underline">
          {t("shell.notFound.action")}
        </Link>
      </Button>
    </StatusPanel>
  );
}
