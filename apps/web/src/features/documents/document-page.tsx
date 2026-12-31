/**
 * The page of a document (`/r/$ref/e/documents/$key`, ADR-0049, #559): its text with the pictures, who stands behind
 * it, and what it belongs to. The element pages' layout: the header, a card with the text, a rail beside it, under
 * it on a phone. It prints as a sheet of its own (`theme/index.css`, `document-print.tsx`): title, version, the
 * line on the approval and a QR code instead of the header and the rail. In a scenario the page shows the
 * scenario's version and says how `main` stands to it.
 */
import { type DocumentPlace, refKind } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  type DocumentTargetFacts,
  documentFacts,
  isElementKey,
  type ModelDocument,
  type ProcessKey,
  type StepSequences,
} from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeftRightIcon, ExternalLinkIcon, PrinterIcon } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { DEFAULT_REF, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { formatDate } from "../account/api-tokens";
import { ELEMENT_CARD, ElementRail, ElementRow, HeaderButtonIcon } from "../element/element-rail";
import { externalHttpHref } from "../element/external-url";
import { OpenReportsLine } from "../reader-reports/open-reports";
import { ReportButton } from "../reader-reports/report-button";
import { ReportsPanel } from "../reader-reports/report-cards";
import type { ReportPlace } from "../reader-reports/reports-data";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { scenarioSlug } from "../scenarios/scenarios";
import { useCompiled } from "../views/compiled";
import { dslPath, enumLabel, findElement, nameOf, usePlainT } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { AiReviseLink } from "./ai-draft-links";
import { AppliesChip, applies } from "./approval-mark";
import { useHeadingToReach } from "./arrive-at-heading";
import { CompareDialog } from "./compare-dialog";
import { ApprovalNote, isProposed, useApprovalLine } from "./document-approval";
import { DocumentMarkdown } from "./document-markdown";
import { printedAddress, printWithPictures, QrCode, useLightPrint } from "./document-print";
import { StandingNote, useStandingSheet } from "./document-standing";
import { DocumentVersions } from "./document-versions";
import { documentLinkQuery, documentTextQuery, documentVersionsQuery } from "./queries";
import { EditDocumentButton } from "./write-document-button";

export function DocumentPage(props: {
  readonly currentRef: string;
  readonly documentKey: string;
  /** The scenario a printed code came from, on `main` only. */
  readonly printedFrom: string | undefined;
  /** The heading a hit of the search leads to. */
  readonly at?: number | undefined;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const { audience } = useAudience();
  const compiled = useCompiled(props.currentRef);
  const found =
    compiled.data === undefined ? undefined : findElement(compiled.data.model, props.documentKey);
  const document = found?.kind === "document" ? found : undefined;
  const name = document?.name ?? enumLabel(pt, "elementKind", "document");
  if (compiled.data === undefined || document === undefined) {
    return (
      <>
        <PageHeader eyebrow={t("nav.instructions")} title={name} />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={props.currentRef}
        />
        {compiled.data !== undefined && (
          <div className="rounded-xl border border-border bg-surface">
            <PanelMessage>{t("explore.state.notFound")}</PanelMessage>
          </div>
        )}
      </>
    );
  }
  return (
    <DocumentDetails
      {...props}
      key={`${props.currentRef} ${document.key}`}
      document={document}
      compiled={compiled.data}
      header={(buttons, isInForce) => (
        <PageHeader
          eyebrow={`${t("nav.instructions")} · ${
            document.documentKind === undefined
              ? enumLabel(pt, "elementKind", "document")
              : enumLabel(pt, "documentKind", document.documentKind)
          }`}
          documentTitle={name}
          title={
            <>
              <span lang={content}>{name}</span>
              {audience === "expert" && (
                <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
                  <span className="sr-only">{" · "}</span>
                  {document.key}
                </span>
              )}
            </>
          }
          {...(isInForce
            ? { titleChip: <AppliesChip /> }
            : document.url === undefined
              ? {}
              : { titleChip: <Chip>{t("documents.page.external")}</Chip> })}
          actions={buttons}
        />
      )}
    />
  );
}

function DocumentDetails(props: {
  readonly currentRef: string;
  readonly printedFrom: string | undefined;
  readonly at?: number | undefined;
  readonly document: ModelDocument;
  readonly compiled: NonNullable<ReturnType<typeof useCompiled>["data"]>;
  /** `isInForce`: the text applies in the company today. */
  readonly header: (buttons: ReactNode, isInForce: boolean) => ReactNode;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const { currentRef, document, compiled } = props;
  const { model } = compiled;
  const session = useSession();
  const sheet = useRef<HTMLElement>(null);
  const [comparing, setComparing] = useState(false);
  useLightPrint();
  const hasText = document.file !== undefined;
  const answer = useQuery({ ...documentTextQuery(currentRef, document.key), enabled: hasText });
  const versions = useQuery({
    ...documentVersionsQuery(currentRef, document.key),
    enabled: hasText,
  });
  const scenario = scenarioSlug(currentRef);
  const other = scenario ?? (currentRef === DEFAULT_REF ? props.printedFrom : undefined);
  const places = useQuery({
    ...documentLinkQuery(document.key, other),
    enabled: other !== undefined,
  });
  const findings = useMemo(
    () =>
      compiled.diagnostics.filter(
        // A text that cannot be read is a finding about its file (C4V-DOC-005).
        ({ target, source }) =>
          target === document.key ||
          (target === undefined && document.file !== undefined && source?.file === document.file),
      ),
    [compiled.diagnostics, document],
  );
  const targets = useMemo(
    () => documentFacts(model, compiled.stepSequences, document),
    [model, compiled.stepSequences, document],
  );
  const at = useHeadingToReach(props.at);
  const text = answer.data?.text ?? null;
  const approval = answer.data?.approval ?? null;
  const proposed = isProposed(currentRef, answer.data);
  const version = versions.data?.versions[0];
  const isInForce =
    text !== null &&
    approval !== null &&
    applies(currentRef, model, document, {
      state: approval.state,
      changed: (answer.data?.standing.changes.length ?? 0) > 0,
    });
  const line = useApprovalLine(currentRef, answer.data);
  const standing = useStandingSheet(document, model, answer.data);
  const department =
    document.department === undefined
      ? t("documents.page.systems")
      : nameOf(model, document.department);
  const main = places.data?.main;
  const url = document.url === undefined ? undefined : externalHttpHref(document.url);
  // The demo company is beside the own data: a code opens `main`, which does not have it.
  const code = !proposed && refKind(currentRef) !== "demo";
  const here = ({ element }: ReportPlace) => element === document.key;
  // What a proposal for a scenario does not change is the scenario's text, valid from its go-live.
  const sheetScenario = scenarioSlug(answer.data?.target ?? currentRef);
  return (
    <>
      <div className="contents print:hidden">
        {props.header(
          <>
            <EditDocumentButton currentRef={currentRef} document={document} />
            <AiReviseLink currentRef={currentRef} document={document} />
            {url !== undefined && (
              <Button asChild variant="primary">
                <a href={url} target="_blank" rel="noopener noreferrer" className="no-underline">
                  <HeaderButtonIcon icon={ExternalLinkIcon} />
                  {t("documents.page.openExternal")}
                  <span className="sr-only"> {t("documents.text.newTab")}</span>
                </a>
              </Button>
            )}
            {scenario !== undefined && text !== null && main?.content != null && (
              <Button onClick={() => setComparing(true)}>
                <HeaderButtonIcon icon={ArrowLeftRightIcon} />
                {t("documents.compare.open")}
              </Button>
            )}
            {text !== null && (
              <Button
                // The sheet names its version, which the history tells.
                disabled={versions.isPending}
                onClick={() => void printWithPictures(sheet)}
              >
                <HeaderButtonIcon icon={PrinterIcon} />
                {t("documents.print.button")}
              </Button>
            )}
            <ReportButton
              currentRef={currentRef}
              commit={compiled.commit}
              places={[{ element: document.key, label: document.name }]}
            />
          </>,
          isInForce,
        )}
      </div>
      <ElementRow>
        <article
          ref={sheet}
          data-document-page=""
          aria-label={document.name}
          lang={content}
          className={cn(
            ELEMENT_CARD,
            "min-w-0 rounded-xl border border-border bg-surface px-6 py-5 print:rounded-none print:border-0 print:p-0 max-sm:px-4",
          )}
        >
          <PrintHead
            document={document}
            department={department}
            line={line}
            standing={standing}
            version={version}
            scenario={sheetScenario}
            address={
              code
                ? printedAddress(
                    session.data?.publicUrl ?? window.location.origin,
                    document.key,
                    sheetScenario,
                  )
                : undefined
            }
          />
          {line !== null && text !== null && (
            <ApprovalNote
              line={line}
              approval={approval}
              catalog={document.department === undefined}
              className="mb-5 pb-4 print:hidden"
            >
              {answer.data !== undefined && (
                <StandingNote
                  currentRef={currentRef}
                  document={document}
                  model={model}
                  answer={answer.data}
                  page
                  settled={!answer.isFetching}
                />
              )}
            </ApprovalNote>
          )}
          <OpenReportsLine currentRef={currentRef} matches={here} className="mb-5" />
          <OtherVersion
            scenario={scenario}
            printedFrom={props.printedFrom}
            places={places.data}
            here={document}
          />
          {hasText && (
            <StateMessage
              loading={answer.isPending}
              error={answer.error}
              step="model"
              currentRef={currentRef}
            />
          )}
          {text !== null && answer.data !== undefined && (
            <DocumentMarkdown text={text} pictures={answer.data.pictures} at={at} />
          )}
          {(answer.data === undefined ? !hasText && document.url === undefined : text === null) && (
            <p className="text-sm text-text-muted">{t("documents.page.noText")}</p>
          )}
          {document.url !== undefined && (
            <p className="text-sm">
              {t("documents.page.elsewhere")}{" "}
              <span className="break-all text-text-muted">{document.url}</span>
            </p>
          )}
        </article>
        <ElementRail
          findings={findings}
          model={model}
          source={document.provenance}
          currentRef={currentRef}
        >
          <aside
            aria-label={t("documents.page.about")}
            className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-border bg-surface px-5 py-[18px] text-[13px]"
          >
            <h2 className="font-semibold text-base">{t("documents.page.about")}</h2>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
              <dt className="text-text-muted">{t("documents.page.department")}</dt>
              <dd>{department}</dd>
              {version !== undefined && (
                <>
                  <dt className="text-text-muted">{t("documents.page.version")}</dt>
                  <dd>{formatDate(locale, version.at)}</dd>
                </>
              )}
            </dl>
            <Targets
              targets={targets}
              stepSequences={compiled.stepSequences}
              document={document}
              model={model}
              currentRef={currentRef}
            />
          </aside>
          {hasText && (
            <DocumentVersions currentRef={currentRef} document={document} compiled={compiled} />
          )}
        </ElementRail>
      </ElementRow>
      <ReportsPanel currentRef={currentRef} matches={here} />
      {comparing && main != null && text !== null && scenario !== undefined && (
        <CompareDialog
          mainKey={main.document}
          scenario={scenario}
          text={text}
          pictures={answer.data?.pictures ?? []}
          onClose={() => setComparing(false)}
        />
      )}
    </>
  );
}

const NOTE = "mb-5 rounded-md bg-info-bg px-3 py-2 text-[13px] text-info-text print:hidden";

/** How the text on the other side stands to this one: `main`'s in a scenario, the scenario's for a printed code. */
function OtherVersion(props: {
  readonly scenario: string | undefined;
  readonly printedFrom: string | undefined;
  readonly places:
    | { readonly main: DocumentPlace | null; readonly scenario: DocumentPlace | null }
    | undefined;
  readonly here: ModelDocument;
}) {
  const { t } = useTranslation();
  const toRef = useOtherRefSearch();
  const { places, here } = props;
  if (places === undefined) return null;
  if (props.scenario !== undefined) {
    if (places.main === null) {
      return <p className={cn(NOTE, "font-semibold")}>{t("documents.page.fromGoLive")}</p>;
    }
    // Both in another system: there is no text to compare.
    if (places.main.content === null && here.content === undefined) return null;
    return (
      <p className={NOTE}>
        {t(
          places.main.content === here.content
            ? "documents.page.sameOnMain"
            : "documents.page.otherOnMain",
        )}
      </p>
    );
  }
  const there = places.scenario;
  if (there === null || there.content === (here.content ?? null)) return null;
  return (
    <p className={NOTE}>
      {t("documents.page.otherInScenario", { name: props.printedFrom })}{" "}
      <Link
        to="/r/$ref/e/documents/$key"
        params={{ ref: there.ref, key: there.document }}
        search={{ ...toRef(there.ref), scenario: undefined }}
        className="font-semibold"
      >
        {t("documents.page.openScenario")}
      </Link>
    </p>
  );
}

/** The parts of a process as it runs; the facts themselves have no order (ADR-0049 §7). */
function inOrder(
  parts: DocumentTargetFacts["parts"],
  target: string,
  sequences: StepSequences,
  model: CompanyModel,
): DocumentTargetFacts["parts"] {
  const process = findElement(model, target);
  const order =
    sequences[target as ProcessKey]?.order ??
    (process?.kind === "process" ? process.steps.map(({ id }) => id) : []);
  const place = ({ step }: { readonly step?: string }) => {
    const at = order.indexOf(step ?? "");
    return at === -1 ? order.length : at;
  };
  return parts.toSorted((a, b) => place(a) - place(b));
}

/** What the document belongs to: each process with its steps, their roles and systems, or each system. */
function Targets(props: {
  readonly targets: readonly DocumentTargetFacts[];
  readonly stepSequences: StepSequences;
  readonly document: ModelDocument;
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { targets, document, model, currentRef } = props;
  const heading = <h3 className="font-semibold text-sm">{t("documents.page.belongsTo")}</h3>;
  if (targets.length === 0) {
    return (
      <div className="space-y-1.5">
        {heading}
        <p>
          {t(
            document.department === undefined
              ? "documents.page.allSystems"
              : "documents.page.wholeDepartment",
          )}
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {heading}
      <ul className="space-y-3">
        {targets.map(({ target, step, parts }) => (
          <li key={`${target} ${step ?? ""}`} className="space-y-1">
            {isElementKey(target, "process") ? (
              <Link
                to="/r/$ref/process/$id"
                params={{ ref: currentRef, id: dslPath(target) }}
                {...(step === undefined ? {} : { search: { step } })}
                className="font-semibold"
              >
                {nameOf(model, target)}
              </Link>
            ) : (
              <Link
                to="/r/$ref/e/$key"
                params={{ ref: currentRef, key: target }}
                className="font-semibold"
              >
                {nameOf(model, target)}
              </Link>
            )}
            {isElementKey(target, "process") && (
              <ul className="space-y-1">
                {inOrder(parts, target, props.stepSequences, model).map((part) => {
                  const named = (kind: string) =>
                    part.facts.flatMap(({ fact, name }) => (fact === kind && name ? [name] : []));
                  const about = [...named("performer"), ...named("system")].join(" · ");
                  return (
                    <li key={part.step ?? ""}>
                      {named("name")[0]}
                      {about !== "" && <span className="text-text-muted"> ({about})</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The head of the printed sheet; on the screen the page's own header stands for it. */
function PrintHead(props: {
  readonly document: ModelDocument;
  readonly department: string;
  readonly line: string | null;
  readonly standing: ReturnType<typeof useStandingSheet>;
  readonly version: { readonly commit: string; readonly at: string } | undefined;
  readonly scenario: string | undefined;
  /** What the code opens; `undefined` for a sheet without one. */
  readonly address: string | undefined;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { document, version } = props;
  return (
    <div
      aria-hidden="true"
      data-print-head=""
      className="mb-5 hidden items-start justify-between gap-6 border-border border-b pb-4 print:flex"
    >
      <div className="min-w-0 space-y-1 text-sm">
        <p className="font-semibold text-2xl leading-tight">{document.name}</p>
        <p>
          {[
            document.documentKind === undefined
              ? undefined
              : enumLabel(pt, "documentKind", document.documentKind),
            props.department,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {/* A sheet for the future must not hang as today's. */}
        {props.scenario !== undefined && (
          <p className="font-semibold">{t("documents.print.scenario", { name: props.scenario })}</p>
        )}
        {props.line !== null && <p className="font-semibold">{props.line}</p>}
        {props.standing.map(({ text, strong }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two steps of one name give the same line, and none ever moves
          <p key={index} className={cn(strong && "font-semibold")}>
            {text}
          </p>
        ))}
        {version === undefined && <p>{t("documents.print.noVersion")}</p>}
        {version !== undefined && (
          <p>
            {t("documents.print.version", {
              date: formatDate(locale, version.at),
              id: shortCommit(version.commit),
            })}
          </p>
        )}
        {props.address !== undefined && <p>{t("documents.print.codeHelp")}</p>}
      </div>
      {props.address !== undefined && <QrCode address={props.address} />}
    </div>
  );
}

/** A well-formed key of a document, as an address may hold anything. */
export function documentKeyOf(value: string): DocumentKey | undefined {
  return isElementKey(value, "document") ? value : undefined;
}
