import { OrgKeySchema } from "@c4visual/api-contract";
import type { CompanyModel, OrgKey } from "@c4visual/model";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { useFindingFocus } from "../diagnostics/use-finding-focus";
import { UploadButton } from "../upload/upload-provider";
import { useCompiled } from "../views/compiled";
import { enumLabel, nameOf, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import {
  canReviewLocal,
  findingCodes,
  groupsOf,
  type LocalElementsSearch,
  type LocalReviewItem,
  type LocalReviewQueue,
  localReviewQueue,
  referenceKinds,
} from "./local-elements";
import { relatedLocals } from "./promote-local";
import { FilterSelect } from "./proposal-list-page";
import { listedProposals, listFilters, statusTotal } from "./proposal-list-search";
import { proposalListQuery } from "./queries";
import { ReviewTabs, type TabCount } from "./review-tabs";

/** What the actions of one element see besides it: the compile the page shows. */
export interface LocalActionsContext {
  readonly model: CompanyModel;
  readonly queue: LocalReviewQueue;
  /** The compiled commit. */
  readonly commit: string;
}

/**
 * The actions of one element (the route passes "In den Katalog übernehmen" and "Vorhandenem
 * Element zuordnen", `useLocalReviewActions`); without them, the rows have none.
 */
export type LocalElementActions = (
  item: LocalReviewItem,
  context: LocalActionsContext,
) => ReactNode;

/**
 * "Prüfung", tab Lokale Elemente (`/r/$ref/review/local`, LocalElements design): the C4V-LOC-001
 * elements of the ref grouped by department, each in the local look with its kind, "Genutzt von",
 * "Verweise", the C4V-LOC-002 hint and, in Expert mode, its key and finding codes. Experts and
 * admins in Expert mode get the actions the route passes (`actions`), and
 * under an element that refers to another local one the note that "Übernehmen" offers it along.
 * Filter `?department=`.
 */
export function LocalElementsPage(props: {
  readonly currentRef: string;
  readonly search: LocalElementsSearch;
  readonly onSearchChange: (search: LocalElementsSearch) => void;
  readonly actions?: LocalElementActions;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const session = useSession().data;
  const headingId = useId();
  const { currentRef, search } = props;
  const expert = audience === "expert";
  const showActions = expert && canReviewLocal(session?.role);

  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const queue = useMemo(
    () =>
      compiled.data === undefined
        ? undefined
        : localReviewQueue(compiled.data.model, compiled.data.diagnostics, locale),
    [compiled.data, locale],
  );
  const groups = queue === undefined ? undefined : groupsOf(queue, search.department);
  const shown = groups?.reduce((sum, group) => sum + group.items.length, 0) ?? 0;

  useFindingFocus("local-", shown > 0);

  // The Vorschläge tab counts what it shows when opened: the list under the audience's defaults.
  const viewer = { userId: session?.user.id ?? "", departments: session?.departments ?? [] };
  const filters = listFilters({}, audience);
  const list = useInfiniteQuery(proposalListQuery(filters, viewer));
  const totals = list.data === undefined ? undefined : listedProposals(list.data.pages).totals;
  const proposalCount: TabCount | undefined =
    totals === undefined ? undefined : { count: statusTotal(totals, filters.status) };

  const labels = diagnosticLabels(model, "management");
  const departmentName = (key: OrgKey) => labels.element(key);
  const departments = (queue?.groups ?? []).flatMap((group) =>
    group.department === undefined
      ? []
      : [{ value: group.department, label: group.name ?? departmentName(group.department) }],
  );

  let body: ReactNode;
  if (compiled.isPending) {
    body = <Message role="status">{t("proposals.local.loading")}</Message>;
  } else if (groups === undefined || model === undefined || queue === undefined) {
    body = <Message role="alert">{t("proposals.local.error")}</Message>;
  } else if (shown === 0) {
    body = (
      <div role="status" className="flex flex-col gap-3 p-4">
        <p className="font-semibold text-sm">
          {search.department === undefined
            ? t("proposals.local.empty.title")
            : t("proposals.local.empty.department", {
                department: departmentName(search.department),
              })}
        </p>
        <p className="text-[13px] text-text-3 leading-[19px]">{t("proposals.local.empty.hint")}</p>
        {search.department !== undefined && (
          <div>
            <Button onClick={() => props.onSearchChange({})}>
              {t("proposals.list.filter.reset")}
            </Button>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-5 p-4">
        {groups.map((group) => (
          <LocalGroup
            key={group.department ?? ""}
            name={
              group.name ??
              (group.department === undefined ? undefined : departmentName(group.department))
            }
            items={group.items}
            context={{ model, queue, commit: compiled.data?.commit ?? "" }}
            currentRef={currentRef}
            actions={showActions ? props.actions : undefined}
          />
        ))}
      </div>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={t("proposals.page.eyebrow")}
        title={t("proposals.page.title")}
        subtitle={t("proposals.page.subtitle")}
        actions={<UploadButton variant="secondary" />}
      />
      <div className="flex flex-col gap-4">
        <ReviewTabs
          currentRef={currentRef}
          active="local"
          proposals={proposalCount}
          local={queue === undefined ? undefined : { count: queue.total }}
        />
        <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
          <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
            <h2
              id={headingId}
              data-local-heading
              tabIndex={-1}
              className="font-semibold text-base outline-none"
            >
              {t("proposals.local.heading")}
            </h2>
            {shown > 0 && (
              <Chip tone="warning" className="whitespace-nowrap py-0.5">
                {t("review.diagnostics.count.warning", { count: shown })}
              </Chip>
            )}
            <span className="text-[13px] text-text-muted">{t("proposals.local.hint")}</span>
            <span className="flex-1" />
            <FilterSelect<OrgKey>
              label={t("proposals.list.filter.department.label")}
              value={search.department}
              allLabel={t("proposals.list.filter.department.all")}
              options={departments}
              parse={(value) => {
                const parsed = OrgKeySchema.safeParse(value);
                return parsed.success ? parsed.data : undefined;
              }}
              onChange={(department) =>
                props.onSearchChange(department === undefined ? {} : { department })
              }
            />
          </div>
          {body}
        </section>
      </div>
    </>
  );
}

function Message(props: { readonly role: "status" | "alert"; readonly children: ReactNode }) {
  return (
    <p role={props.role} className="px-4 py-6 text-sm text-text-3">
      {props.children}
    </p>
  );
}

/** One department: the label "EINKAUF · 2", then its elements. */
function LocalGroup(props: {
  readonly name: string | undefined;
  readonly items: readonly LocalReviewItem[];
  readonly context: LocalActionsContext;
  readonly currentRef: string;
  readonly actions: LocalElementActions | undefined;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="m-0 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
        {t("proposals.local.group", {
          department: props.name ?? t("proposals.local.noDepartment"),
          count: props.items.length,
        })}
      </h3>
      {props.items.map((item) => (
        <LocalRow
          key={item.element.key}
          item={item}
          context={props.context}
          currentRef={props.currentRef}
          actions={props.actions}
        />
      ))}
    </section>
  );
}

/**
 * One local element in the local look (`warning-card` fill, 1.5px dashed local border): name
 * (Expert: key), kind line, the C4V-LOC-002 hint, with the actions the 12px note "Hängt an
 * <Name> (lokal): Übernehmen bietet das System mit an." per local element it refers to,
 * "Genutzt von", "Verweise", "Befunde" (Expert: the codes) and the actions.
 */
function LocalRow(props: {
  readonly item: LocalReviewItem;
  readonly context: LocalActionsContext;
  readonly currentRef: string;
  readonly actions: LocalElementActions | undefined;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const expert = audience === "expert";
  const { item } = props;
  const { model } = props.context;
  const { element } = item;
  const requires =
    props.actions === undefined ? [] : relatedLocals(props.context.queue, item).requires;
  const kinds = referenceKinds(item)
    .map((kind) => enumLabel(plain, "elementKind", kind))
    .sort(new Intl.Collator(locale).compare);
  const labels = diagnosticLabels(model, audience);
  return (
    <article
      aria-label={element.name}
      id={`local-${element.key}`}
      tabIndex={-1}
      data-element={element.key}
      className="flex flex-wrap items-center gap-4 rounded-lg border-[1.5px] border-local-border border-dashed bg-warning-card px-3.5 py-3"
    >
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <Link
            to="/r/$ref/e/$key"
            params={{ ref: props.currentRef, key: element.key }}
            className="font-semibold text-sm text-text no-underline hover:text-accent"
          >
            {element.name}
          </Link>
          {expert && <span className="font-mono text-text-muted text-xs">{element.key}</span>}
        </span>
        <span className="text-[13px] text-text-3">{kindLine(element, model, plain)}</span>
        {item.similar !== undefined && (
          <span className="flex flex-wrap gap-1.5">
            <Chip tone="warning" className="whitespace-nowrap py-0.5">
              {t("proposals.local.similar", { name: nameOf(model, item.similar) })}
            </Chip>
          </span>
        )}
        {requires.map((other) => (
          <span key={other.element.key} className="text-text-muted text-xs">
            {t("proposals.local.requires", {
              name: other.element.name,
              what: t(`proposals.local.promote.definite.${other.element.kind}`),
            })}
          </span>
        ))}
      </div>
      <dl className="m-0 grid min-w-0 flex-[0_1_300px] grid-cols-[96px_minmax(0,1fr)] gap-x-2.5 gap-y-1 text-[13px]">
        <dt className="text-text-muted">{t("proposals.local.fact.usedBy")}</dt>
        <dd className="m-0">
          {item.users.length === 0
            ? t("proposals.local.fact.none")
            : item.users
                .map((user) =>
                  user.count === undefined
                    ? user.name
                    : t("proposals.local.user", { name: user.name, count: user.count }),
                )
                .join(", ")}
        </dd>
        <dt className="text-text-muted">{t("proposals.local.fact.references")}</dt>
        <dd className="m-0">
          {item.references.length === 0
            ? "0"
            : t("proposals.local.references", {
                count: item.references.length,
                kinds: kinds.join(", "),
              })}
        </dd>
        {expert && (
          <>
            <dt className="text-text-muted">{t("proposals.local.fact.findings")}</dt>
            <dd className="m-0 flex flex-wrap gap-1">
              {findingCodes(item).map(({ code, severity }) => {
                const finding = item.findings.find((diagnostic) => diagnostic.code === code);
                return (
                  <span
                    key={code}
                    data-finding={code}
                    title={
                      finding === undefined ? undefined : diagnosticMessage(locale, finding, labels)
                    }
                  >
                    <Chip tone={severity} className="whitespace-nowrap py-0.5 font-mono">
                      {code}
                    </Chip>
                  </span>
                );
              })}
            </dd>
          </>
        )}
      </dl>
      {props.actions !== undefined && (
        <div className="flex flex-wrap items-center gap-2">
          {props.actions(item, props.context)}
        </div>
      )}
    </article>
  );
}

/**
 * "Lokales System · Tabellenkalkulation · <Beschreibung>": the kind, then for a system its
 * category, for an interface its endpoints and protocol, then the description.
 */
function kindLine(
  element: LocalReviewItem["element"],
  model: CompanyModel,
  t: ReturnType<typeof usePlainT>,
): string {
  const parts = [t(`proposals.local.kind.${element.kind}`)];
  if (element.kind === "system" && element.category !== undefined) {
    parts.push(enumLabel(t, "systemCategory", element.category));
  }
  if (element.kind === "interface") {
    parts.push(`${nameOf(model, element.source)} → ${nameOf(model, element.target)}`);
    if (element.protocol !== undefined) parts.push(enumLabel(t, "protocol", element.protocol));
  }
  if (element.description !== undefined) parts.push(element.description);
  return parts.join(" · ");
}
