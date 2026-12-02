/**
 * What is behind a line: selecting an interface edge of the landscape, a bundled one of a
 * collapsed group included, opens this sheet in the place of the element panel (the same
 * sheet look, its close button and Escape). It lists every interface the line stands for, each
 * with its name as a link to its element page, its direction, the carried data, its kind, format
 * and trigger, and its findings: the texts of the interface catalogue (`table-texts.ts`).
 * The interfaces are grouped by the pair of systems they connect; each pair ends with
 * "Dieses Paar in der Schnittstellenliste zeigen", the catalogue filtered to `from` and `to`
 * (one link per direction the pair's one-way interfaces take).
 *
 * Built from the existing sheet and catalogue parts.
 */
import type { CompanyModel, Diagnostic, LandscapeKey } from "@c4visual/model";
import {
  deriveInterfaceCatalog,
  type InterfaceCatalogRow,
  type ViewEdge,
  type ViewGraph,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { XIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import {
  dataTexts,
  directionText,
  findingTexts,
  formatText,
  protocolText,
  triggerText,
} from "../catalog/table-texts";
import { nameOf, qualifiedName, type Translate, usePlainT } from "../views/text";
import { Label, SEVERITY_TEXT } from "../views/ui/panel";

/** The interface edge of `graph` with this id, a bundle included; else undefined. */
export function interfaceEdge(graph: ViewGraph | undefined, id: string | null) {
  if (graph === undefined || id === null) return undefined;
  const edge = graph.edges.find((candidate) => candidate.id === id);
  return edge?.kind === "interface" && edge.change !== "removed" ? edge : undefined;
}

export interface EdgePair {
  /** The two systems, in the order of the first interface. */
  readonly systems: readonly [LandscapeKey, LandscapeKey];
  readonly rows: readonly InterfaceCatalogRow[];
  /** The catalogue's `from`/`to` filters that show every interface of the pair. */
  readonly directions: readonly { readonly from: LandscapeKey; readonly to: LandscapeKey }[];
}

/**
 * The interfaces behind `edge`, grouped by the systems they connect, in catalogue order. A
 * `<->` interface matches both directions of the catalogue's filters (`endsAt`), so a pair needs
 * one direction per way its one-way interfaces go, and one when it has only `<->` interfaces.
 */
export function edgePairs(
  rows: readonly InterfaceCatalogRow[],
  edge: Pick<ViewEdge, "elements">,
): EdgePair[] {
  const behind = new Set<string>(edge.elements);
  const pairs = new Map<string, InterfaceCatalogRow[]>();
  for (const row of rows) {
    if (!behind.has(row.interface)) continue;
    const id = [row.fromSystem, row.toSystem].sort().join("\n");
    const list = pairs.get(id) ?? [];
    list.push(row);
    pairs.set(id, list);
  }
  return [...pairs.values()].map((list) => {
    const first = list[0] as InterfaceCatalogRow;
    const directions = new Map<string, { from: LandscapeKey; to: LandscapeKey }>();
    for (const row of list) {
      if (!row.bidirectional) {
        directions.set(`${row.fromSystem}\n${row.toSystem}`, {
          from: row.fromSystem,
          to: row.toSystem,
        });
      }
    }
    if (directions.size === 0) directions.set("", { from: first.fromSystem, to: first.toSystem });
    return {
      systems: [first.fromSystem, first.toSystem],
      rows: list,
      directions: [...directions.values()],
    };
  });
}

export function EdgeSheet(props: {
  readonly edge: ViewEdge;
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly currentRef: string;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { model, diagnostics, edge } = props;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const catalog = useMemo(
    () => deriveInterfaceCatalog(model, diagnostics, collator.compare),
    [model, diagnostics, collator],
  );
  const pairs = useMemo(() => edgePairs(catalog.rows, edge), [catalog, edge]);
  const title = t("explore.landscape.edgeInterfaces");
  return (
    <aside
      lang={locale}
      aria-label={title}
      data-sheet=""
      className="box-border flex max-h-[55%] min-w-0 flex-none flex-col gap-3.5 overflow-y-auto border-border border-t bg-surface p-4 text-[13px] [--element-label-width:136px] md:max-h-none md:w-[384px] md:border-t-0 md:border-l"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        props.onClose();
      }}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Label>{t("explore.interfaces.title")}</Label>
          <h2 className="m-0 font-semibold text-lg">{title}</h2>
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
      {pairs.map((pair) => (
        <section
          key={pair.systems.join("\n")}
          className="flex flex-col gap-3"
          aria-label={`${nameOf(model, pair.systems[0])} – ${nameOf(model, pair.systems[1])}`}
        >
          <Label>
            {nameOf(model, pair.systems[0])} – {nameOf(model, pair.systems[1])}
          </Label>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {pair.rows.map((row) => (
              <li key={row.interface} data-interface={row.interface}>
                <InterfaceFacts
                  row={row}
                  model={model}
                  currentRef={props.currentRef}
                  t={pt}
                  noFindings={t("explore.element.noFindings")}
                />
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-1.5">
            {pair.directions.map((direction) => (
              <Link
                key={`${direction.from}\n${direction.to}`}
                to="/r/$ref/e/interfaces"
                params={{ ref: props.currentRef }}
                search={{ from: direction.from, to: direction.to }}
                className="self-start text-accent underline hover:text-accent-hover"
              >
                {pair.directions.length === 1
                  ? t("explore.landscape.inCatalog")
                  : t("explore.landscape.inCatalogDirection", {
                      from: nameOf(model, direction.from),
                      to: nameOf(model, direction.to),
                    })}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </aside>
  );
}

function InterfaceFacts(props: {
  readonly row: InterfaceCatalogRow;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly t: Translate;
  readonly noFindings: string;
}) {
  const { row, model, t } = props;
  const column = (name: string) => t(`explore.interfaces.column.${name}`);
  const arrow = row.bidirectional ? "↔" : "→";
  const facts = [
    {
      name: "direction",
      value: `${qualifiedName(model, row.from)} ${arrow} ${qualifiedName(model, row.to)} (${directionText(t, row)})`,
    },
    { name: "data", value: dataTexts(model, row).join(", ") },
    { name: "kind", value: protocolText(t, row) },
    { name: "format", value: formatText(t, row) },
    { name: "trigger", value: triggerText(t, row) },
  ].filter((fact) => fact.value !== "");
  const findings = findingTexts(t, row);
  return (
    <div className="flex flex-col gap-1.5">
      <Link
        to="/r/$ref/e/$key"
        params={{ ref: props.currentRef, key: row.interface }}
        className="self-start font-semibold no-underline hover:underline"
      >
        {row.name}
      </Link>
      <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
        {facts.map((fact) => (
          <div key={fact.name} className="contents" data-fact={fact.name}>
            <dt className="text-text-muted">{column(fact.name)}</dt>
            <dd className="m-0 min-w-0 hyphens-auto [overflow-wrap:anywhere]">{fact.value}</dd>
          </div>
        ))}
        <div className="contents" data-fact="findings">
          <dt className="text-text-muted">{column("findings")}</dt>
          <dd className="m-0 min-w-0">
            {findings.length === 0 ? (
              <span className="text-text-3">{props.noFindings}</span>
            ) : (
              findings.map((finding, index) => (
                <span key={finding.severity} className={cn(SEVERITY_TEXT[finding.severity])}>
                  {index > 0 && ", "}
                  {finding.text}
                </span>
              ))
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}
