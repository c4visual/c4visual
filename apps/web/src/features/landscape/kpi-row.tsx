/**
 * The six KPI tiles of the Management design (docs/design/README.md). Finding counts
 * take a severity colour if non-zero.
 *
 * At company size (docs/design/README.md "Views at company size") a tile names at most
 * the first few departments, processes or interfaces (`shownNames`: those with the most findings)
 * and sums up the rest ("und 9 weitere"); the whole list is the line's tooltip. Each tile is a
 * link to where its number is listed (`KpiTarget`): the systems to "Architektur", the interfaces
 * to its interface catalogue (the manual ones to the catalogue filtered to them), the shadow IT
 * to the review tab "Lokale Elemente", the Medienbrüche and OT findings to their view or to the
 * diagnostics list; a tile of findings that counts nothing is no link.
 */
import type { DiagnosticCode } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAudience } from "../../preferences/audience-provider";
import type { Compiled } from "../views/compiled";
import { FindingLink } from "../views/finding-cards";
import { findElement } from "../views/text";
import { Kpi, type KpiTile } from "../views/ui/panel";
import { viewAudience } from "../views/use-view-graph";
import { findingsTarget, type KpiTarget, landscapeKpis, shownNames } from "./kpis";

/** A tile's `link` for `target`; `undefined` (a plain tile) without one. */
function linkTo(target: KpiTarget | undefined, currentRef: string) {
  if (target === undefined) return undefined;
  return (tile: KpiTile) => <KpiLink target={target} currentRef={currentRef} {...tile} />;
}

function KpiLink(props: KpiTile & { readonly target: KpiTarget; readonly currentRef: string }) {
  const { target, currentRef, className, children } = props;
  const params = { ref: currentRef };
  switch (target.view) {
    case "catalog":
      return (
        <Link to="/r/$ref/e" params={params} className={className}>
          {children}
        </Link>
      );
    case "interfaces":
      return (
        <Link
          to="/r/$ref/e/interfaces"
          params={params}
          search={target.manual === true ? { manual: true } : {}}
          className={className}
        >
          {children}
        </Link>
      );
    case "localElements":
      return (
        <Link to="/r/$ref/review/local" params={params} className={className}>
          {children}
        </Link>
      );
    case "diagnostics":
      return (
        <Link
          to="/r/$ref/diagnostics"
          params={params}
          search={target.code === undefined ? {} : { code: target.code }}
          className={className}
        >
          {children}
        </Link>
      );
    default:
      return (
        <FindingLink target={target} currentRef={currentRef} className={className}>
          {children}
        </FindingLink>
      );
  }
}

export function KpiRow(props: { readonly compiled: Compiled; readonly currentRef: string }) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { compiled, currentRef } = props;
  const { model, diagnostics } = compiled;
  const kpis = useMemo(() => landscapeKpis(model, diagnostics), [model, diagnostics]);
  const name = (key: string) => findElement(model, key)?.name ?? key;
  const findings = (code: DiagnosticCode) =>
    linkTo(
      findingsTarget(model, diagnostics, code, {
        audience: viewAudience(audience),
        ref: currentRef,
      }),
      currentRef,
    );

  // Shadow IT: "Einkauf 2 · Produktion 1", from five departments on "… · 9 weitere Abteilungen".
  const departments = kpis.shadowIt.departments.map(
    ({ department, count }) => `${name(department)} ${count}`,
  );
  const shadow = shownNames(departments);
  const shadowMeta =
    shadow.more === 0
      ? departments.join(" · ")
      : t("explore.landscape.kpi.shadowItMore", {
          departments: shadow.shown.join(" · "),
          number: shadow.more,
        });

  // Medienbrüche: "in Order-to-Cash", from five processes on "in A, B, C und 9 weiteren".
  const processes = kpis.medienbrueche.processes.map(name);
  const inProcesses = t("explore.landscape.kpi.inProcesses", { processes: processes.join(", ") });
  const process = shownNames(processes);
  const processMeta =
    process.more === 0
      ? inProcesses
      : t("explore.landscape.kpi.inProcessesMore", {
          processes: process.shown.join(", "),
          number: process.more,
        });

  // OT direct access: the interfaces' names, from five on "A, B, C und 9 weitere".
  const interfaces = kpis.otDirect.interfaces.map(name);
  const direct = shownNames(interfaces);
  const directMeta =
    direct.more === 0
      ? interfaces.join(", ")
      : t("explore.landscape.kpi.more", {
          names: direct.shown.join(", "),
          number: direct.more,
        });

  return (
    <section
      aria-label={t("explore.landscape.kpi.label")}
      className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3"
    >
      <Kpi
        label={t("explore.landscape.kpi.systems")}
        value={kpis.systems.total}
        meta={t("explore.landscape.kpi.systemsMeta", {
          catalog: kpis.systems.catalog,
          local: kpis.systems.local,
        })}
        link={linkTo({ view: "catalog" }, currentRef)}
      />
      <Kpi
        label={t("explore.landscape.kpi.interfaces")}
        value={kpis.interfaces.total}
        meta={t("explore.landscape.kpi.interfacesMeta", { count: kpis.interfaces.shopFloor })}
        link={linkTo({ view: "interfaces" }, currentRef)}
      />
      <Kpi
        label={t("explore.landscape.kpi.manual")}
        value={kpis.manual}
        tone={kpis.manual > 0 ? "info" : undefined}
        meta={t("explore.landscape.kpi.manualMeta")}
        link={
          kpis.manual > 0 ? linkTo({ view: "interfaces", manual: true }, currentRef) : undefined
        }
      />
      <Kpi
        label={t("explore.landscape.kpi.shadowIt")}
        value={kpis.shadowIt.total}
        tone={kpis.shadowIt.total > 0 ? "warning" : undefined}
        meta={shadowMeta}
        metaTitle={shadow.more === 0 ? undefined : departments.join(" · ")}
        link={kpis.shadowIt.total > 0 ? linkTo({ view: "localElements" }, currentRef) : undefined}
      />
      <Kpi
        label={t("explore.landscape.kpi.medienbrueche")}
        value={kpis.medienbrueche.total}
        tone={kpis.medienbrueche.total > 0 ? "warning" : undefined}
        meta={processes.length > 0 ? processMeta : undefined}
        metaTitle={process.more === 0 ? undefined : inProcesses}
        link={findings("C4V-PR-003")}
      />
      <Kpi
        label={t("explore.landscape.kpi.otDirect")}
        value={kpis.otDirect.total}
        tone={kpis.otDirect.total > 0 ? "warning" : undefined}
        meta={directMeta || undefined}
        metaTitle={direct.more === 0 ? undefined : interfaces.join(", ")}
        link={findings("C4V-OT-001")}
      />
    </section>
  );
}
