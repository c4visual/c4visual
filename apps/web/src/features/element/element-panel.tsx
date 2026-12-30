/**
 * The element panel (docs/product/views.md, "Element panel"): details, usage, findings and, for
 * Experts, the key and the DSL source location with its links into the editor. Beside a diagram it
 * is the selection's side panel; on `/r/$ref/e/$key` it is the page's content. The well-known
 * properties (spec §5) read as labelled fields in "Betrieb und Portfolio", before the free
 * properties; the findings include the date-relative ones for the viewer's current day.
 */
import {
  type CompanyModel,
  compareDiagnostics,
  currencyOf,
  type Diagnostic,
  type ModelElement,
  portfolioDateFindings,
  type StepSequences,
} from "@c4visual/model";
import {
  type ElementFacts,
  elementFacts,
  type Fact,
  type FactValue,
  freeDetails,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { XIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { areaOfKind, useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { SystemTables } from "../catalog/system-tables";
import { OpenInEditorButton, SourceLink } from "../editor/source-link";
import { portfolioLabel, portfolioText } from "../portfolio/portfolio";
import { useToday } from "../portfolio/today";
import {
  enumLabel,
  findElement,
  nameOf,
  qualifiedName,
  type Translate,
  usePlainT,
} from "../views/text";
import { Chip, Label, SIDE_SHEET } from "../views/ui/panel";
import { ElementViewLinks } from "./element-links";
import { ELEMENT_CARD, ElementRail, ElementRow, FindingList } from "./element-rail";
import { ExternalUrl } from "./external-url";
import { shownFacts } from "./shown-facts";

/** The facts of one element as a definition list (the approved page/panel label width). */
function FactList(props: {
  readonly facts: readonly Fact[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const shown = props.facts.filter((fact) => props.technical || fact.technical !== true);
  if (shown.length === 0) return null;
  return (
    <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
      {shown.map((fact) => (
        <FactRow key={fact.property ?? fact.name} {...props} fact={fact} />
      ))}
    </dl>
  );
}

function FactRow(props: {
  readonly fact: Fact;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const { fact, t } = props;
  const label =
    fact.name === "property" ? (fact.property ?? "") : t(`explore.element.fact.${fact.name}`);
  return (
    <>
      <dt
        className={cn(
          "text-text-muted",
          fact.name === "property" && props.technical && "font-mono text-xs",
        )}
      >
        {label}
      </dt>
      <dd className="m-0 min-w-0 hyphens-auto [overflow-wrap:anywhere]">
        {fact.name === "tags" ? (
          <span className="flex flex-wrap gap-1">
            {fact.values.map((value, index) => (
              <Chip key={valueKey(value, index)} tone="accent" className="px-1.5 py-px">
                {value.kind === "text" ? value.text : ""}
              </Chip>
            ))}
          </span>
        ) : (
          fact.values.map((value, index) => (
            <span key={valueKey(value, index)}>
              {index > 0 && ", "}
              <Value {...props} value={value} short={OWN_PARTS.has(fact.name)} />
            </span>
          ))
        )}
      </dd>
    </>
  );
}

/**
 * A value's React key: its position and the value, since a list statement adds up duplicates
 * included (two equal tags, a data `holds` names twice).
 */
function valueKey(value: FactValue, index: number): string {
  if (value.kind === "element") return `${index}:${value.key}`;
  if (value.kind === "enum") return `${index}:${value.set}.${value.value}`;
  return `${index}:${value.text}`;
}

/**
 * Facts that list the element's own parts: their names need no "System ·" prefix, a table's
 * columns no „TABELLE.“.
 */
const OWN_PARTS: ReadonlySet<Fact["name"]> = new Set(["parts", "groups", "children", "columns"]);

function Value(props: {
  readonly value: FactValue;
  /** The plain name, without the enclosing system or object. */
  readonly short?: boolean;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
}): ReactNode {
  const { value } = props;
  const areas = useAreas(props.currentRef);
  // Texts and names are the workspace's, in its language; value words are the UI's.
  const content = useContentLocale();
  if (value.kind === "text") {
    return value.mono === true && props.technical ? (
      <span className="font-mono text-xs">{value.text}</span>
    ) : (
      <span lang={content}>{value.text}</span>
    );
  }
  if (value.kind === "enum") return enumLabel(props.t, value.set, value.value);
  const name =
    props.short === true ? nameOf(props.model, value.key) : qualifiedName(props.model, value.key);
  // An unresolved reference (C4V-REF-001/002) stays a key the model lacks: text, not a link to
  // a page that does not exist.
  // One of an area that is switched off has no page to go to either.
  const element = findElement(props.model, value.key);
  if (element === undefined || !areas.isOn(areaOfKind(element.kind)))
    return <span lang={content}>{name}</span>;
  return (
    <>
      <Link
        to="/r/$ref/e/$key"
        params={{ ref: props.currentRef, key: value.key }}
        lang={content}
        className="no-underline hover:underline"
      >
        {name}
      </Link>
      {value.archived === true && (
        <span className="text-text-muted"> {props.t("explore.element.archived")}</span>
      )}
    </>
  );
}

/**
 * Where the element is declared: `file:line` (1-based), Experts only, as a link to that line in
 * the editor of `currentRef`.
 */
function SourceLine(props: { readonly element: ModelElement; readonly currentRef: string }) {
  const t = usePlainT();
  return (
    <div className="flex items-center gap-2">
      <Label>{t("explore.element.source")}</Label>
      <span className="flex-1" />
      {/* A long path breaks inside the panel instead of running out of it. */}
      <SourceLink
        source={props.element.provenance}
        currentRef={props.currentRef}
        className="min-w-0 break-all text-right text-text-3"
      />
    </div>
  );
}

/** Kind label, name, the key for Experts, and the local / external markers. */
function ElementTitle(props: {
  readonly element: ModelElement;
  readonly technical: boolean;
  readonly heading: "h2" | "none";
}) {
  const t = usePlainT();
  const { element } = props;
  const external = element.kind === "system" && element.external;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label>{enumLabel(t, "elementKind", element.kind)}</Label>
      {props.heading === "h2" && <h2 className="m-0 font-semibold text-lg">{element.name}</h2>}
      {props.technical && (
        <span className="break-all font-mono text-text-muted text-xs">{element.key}</span>
      )}
      {(element.provenance.local || external) && (
        <span className="mt-1 flex flex-wrap gap-1.5">
          {element.provenance.local && <Chip tone="warning">{t("explore.element.local")}</Chip>}
          {external && <Chip>{t("explore.element.external")}</Chip>}
        </span>
      )}
    </div>
  );
}

/**
 * "Betrieb und Portfolio": the element's well-known properties as labelled fields in plain words
 * (value words, dates and numbers in the locale's format, the cost with the workspace's currency).
 */
function PortfolioSection(props: { readonly facts: ElementFacts; readonly model: CompanyModel }) {
  const t = usePlainT();
  const { locale } = useLocale();
  const content = useContentLocale();
  const { portfolio } = props.facts;
  if (portfolio.length === 0) return null;
  const currency = currencyOf(props.model);
  return (
    <section className="flex flex-col gap-2" aria-label={t("explore.element.portfolio")}>
      <Label>{t("explore.element.portfolio")}</Label>
      <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
        {portfolio.map((field) => (
          <div key={field.key} className="contents" data-property={field.key}>
            <dt className="text-text-muted">{portfolioLabel(t, field.key)}</dt>
            <dd
              // A text (owners, say) or an unrecognised value is the workspace's.
              lang={field.type === "text" || field.value === undefined ? content : undefined}
              className="m-0 min-w-0 hyphens-auto [overflow-wrap:anywhere]"
            >
              {portfolioText(field, { t, locale, currency })}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * The findings the panel lists: the compile's about the element, plus the date-relative ones of
 * its well-known properties for the viewer's current day (`portfolioDateFindings`), sorted as
 * the engine sorts.
 */
export function useElementFindings(
  facts: ElementFacts,
  model: CompanyModel,
): readonly Diagnostic[] {
  const today = useToday();
  const dated = useMemo(() => portfolioDateFindings(model, today), [model, today]);
  return useMemo(() => {
    const own = dated.filter((finding) => finding.target === facts.element.key);
    return own.length === 0
      ? facts.diagnostics
      : [...facts.diagnostics, ...own].sort(compareDiagnostics);
  }, [dated, facts]);
}

/** The panel's sections for `facts`. */
function ElementSections(props: {
  readonly facts: ElementFacts;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  /** A section after „Nutzung“ (a system page's „Tabellen“). */
  readonly afterUsage?: ReactNode;
  /** The page's rail lists the findings and the source: leave them out here. */
  readonly rail?: boolean;
}) {
  const t = usePlainT();
  const { facts, technical } = props;
  const list = { model: props.model, currentRef: props.currentRef, technical, t };
  const findings = useElementFindings(facts, props.model);
  // The kind's details and the tags, then the well-known properties, then the free ones.
  const free = freeDetails(facts);
  return (
    <>
      {facts.element.description !== undefined && (
        <p className="m-0 whitespace-pre-line text-text-3 leading-[19px]">
          {facts.element.description}
        </p>
      )}
      {facts.element.url !== undefined && (
        <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
          <dt className="text-text-muted">{t("explore.element.link")}</dt>
          <dd className="m-0 min-w-0 break-all">
            <ExternalUrl value={facts.element.url} />
          </dd>
        </dl>
      )}
      <FactList {...list} facts={free.filter((fact) => fact.name !== "property")} />
      <PortfolioSection facts={facts} model={props.model} />
      <FactList {...list} facts={free.filter((fact) => fact.name === "property")} />
      {facts.usage.length > 0 && (
        <section className="flex flex-col gap-2" aria-label={t("explore.element.usage")}>
          <Label>{t("explore.element.usage")}</Label>
          <FactList {...list} facts={facts.usage} />
        </section>
      )}
      {props.afterUsage}
      {props.rail !== true && (
        <>
          <section className="flex flex-col gap-2" aria-label={t("explore.element.findings")}>
            <Label>{t("explore.element.findings")}</Label>
            <FindingList diagnostics={findings} model={props.model} />
          </section>
          {technical && <SourceLine element={facts.element} currentRef={props.currentRef} />}
        </>
      )}
    </>
  );
}

/** The sheet's primary action: opening the element's deeper view (`drillDown`). */
export interface ElementPanelAction {
  readonly label: string;
  readonly onClick: () => void;
}

/**
 * The selection's side panel: everything about one element, a link to its page, close. As a
 * `sheet` (`DiagramPanel`'s `side`: the landscape, „Herkunft der Zahlen“, Datenmodell) it is its
 * own card beside the diagram's frame (`SIDE_SHEET`: 384px, the comparison list's column, as
 * tall as its content and sticky while the page scrolls; below the frame in a narrow row); its
 * `action` (the element's deeper view: "Systemkontext", else "Öffnen") is the
 * primary button under the title, and the view link among the buttons below is left out. Escape
 * inside it closes it (`onClose`, which also gives the focus back to the card).
 */
export function ElementPanel(props: {
  readonly elementKey: string;
  readonly model: CompanyModel;
  readonly stepSequences: StepSequences;
  readonly diagnostics: readonly Diagnostic[];
  readonly currentRef: string;
  readonly onClose: () => void;
  readonly className?: string;
  readonly sheet?: boolean;
  readonly action?: ElementPanelAction;
  /** A secondary button beside `action` (the landscape's "Umfeld zeigen"). */
  readonly secondaryAction?: ElementPanelAction;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const areas = useAreas(props.currentRef);
  const all = elementFacts(props.model, props.diagnostics, props.elementKey, props.stepSequences);
  const { locale } = useLocale();
  if (all === undefined) return null;
  const facts = shownFacts(all, props.model, areas);
  const sheet = props.sheet === true;
  return (
    <aside
      lang={locale}
      aria-label={t("explore.element.panel", { name: facts.element.name })}
      className={cn(
        "flex min-w-0 flex-col gap-3.5 bg-surface p-4 text-[13px] [--element-label-width:136px]",
        sheet ? SIDE_SHEET : "flex-[1_1_280px] rounded-xl border border-border",
        props.className,
      )}
      data-sheet={sheet ? "" : undefined}
      onKeyDown={
        sheet
          ? (event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              props.onClose();
            }
          : undefined
      }
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <ElementTitle element={facts.element} technical={technical} heading="h2" />
        </div>
        <Button
          size="icon"
          className="size-8"
          aria-label={t("explore.element.close")}
          title={t("explore.element.close")}
          onClick={props.onClose}
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
      {(props.action !== undefined || props.secondaryAction !== undefined) && (
        <div className="flex flex-wrap gap-2">
          {props.action !== undefined && (
            <Button variant="primary" onClick={props.action.onClick}>
              {props.action.label}
            </Button>
          )}
          {props.secondaryAction !== undefined && (
            <Button onClick={props.secondaryAction.onClick}>{props.secondaryAction.label}</Button>
          )}
        </div>
      )}
      <ElementSections
        facts={facts}
        model={props.model}
        currentRef={props.currentRef}
        technical={technical}
      />
      <div className="flex flex-wrap gap-2">
        {technical && (
          // One primary per area: beside the sheet's primary action it is secondary.
          <OpenInEditorButton
            source={facts.element.provenance}
            currentRef={props.currentRef}
            variant={props.action === undefined ? "primary" : "secondary"}
          />
        )}
        <ElementViewLinks
          element={facts.element}
          currentRef={props.currentRef}
          details
          views={props.action === undefined}
        />
      </div>
    </aside>
  );
}

/**
 * The element page's body: the card (title block, details and usage) beside the rail
 * („Befunde“, for Experts „Quelle“). A system's page adds „Tabellen“ after „Nutzung“ in Expert
 * mode: its tables are physical names, which Management mode leaves out. The view link and „In
 * Datenquellen zeigen“ are the page header's buttons (`ElementHeaderActions`).
 */
export function ElementDetails(props: {
  readonly elementKey: string;
  readonly model: CompanyModel;
  readonly stepSequences: StepSequences;
  readonly diagnostics: readonly Diagnostic[];
  readonly currentRef: string;
}) {
  const areas = useAreas(props.currentRef);
  const facts = elementFacts(props.model, props.diagnostics, props.elementKey, props.stepSequences);
  if (facts === undefined) return null;
  return <ElementBody {...props} facts={shownFacts(facts, props.model, areas)} />;
}

function ElementBody(props: {
  readonly facts: ElementFacts;
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const { audience } = useAudience();
  const t = usePlainT();
  const technical = audience === "expert";
  const { locale } = useLocale();
  const { element } = props.facts;
  // Of a system or module they stand in „Wissen“ below.
  const facts =
    element.kind === "system" || element.kind === "module"
      ? { ...props.facts, usage: props.facts.usage.filter(({ name }) => name !== "documents") }
      : props.facts;
  const findings = useElementFindings(facts, props.model);
  return (
    <ElementRow>
      <div
        lang={locale}
        className={cn(
          "flex min-w-0 flex-col gap-3.5 rounded-xl border border-border bg-surface p-5 text-[13px] [--element-label-width:152px]",
          ELEMENT_CARD,
        )}
      >
        <ElementTitle element={element} technical={false} heading="none" />
        <ElementSections
          facts={facts}
          model={props.model}
          currentRef={props.currentRef}
          technical={technical}
          rail
          afterUsage={
            element.kind === "system" && technical ? (
              <SystemTables
                model={props.model}
                system={element.key}
                currentRef={props.currentRef}
                technical={technical}
                t={t}
              />
            ) : undefined
          }
        />
      </div>
      <ElementRail
        findings={findings}
        model={props.model}
        source={element.provenance}
        currentRef={props.currentRef}
      />
    </ElementRow>
  );
}
