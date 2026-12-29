import type { Area } from "@c4visual/api-contract";
import { Link, useMatches } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCompiled } from "../../features/views/compiled";
import { findElement } from "../../features/views/text";
import { areaOfPage, useAreas } from "../../lib/areas";
import { useAudience } from "../../preferences/audience-provider";
import { usePageTitle } from "../../theme/page-title";
import { Button } from "../ui/button";

/**
 * A page of an area that is switched off (ADR-0055) says so in its place. A page that is shown stays until it is left: the session is read anew
 * now and then, and what somebody is writing must not go away because an admin switched the area off meanwhile. Switched on again it is there at once.
 */
export function AreaGate(props: { readonly currentRef: string; readonly children: ReactNode }) {
  const areas = useAreas(props.currentRef);
  const page = useMatches({
    select: (matches) => {
      const { pathname, params } = matches.at(-1) ?? { pathname: "", params: {} };
      const { key } = params as { readonly key?: string };
      const routeIds = matches.map(({ routeId }) => routeId);
      return { path: pathname, key, area: areaOfPage(routeIds, key) };
    },
    structuralSharing: true,
  });
  const isOn = areas.isOn(page.area);
  /** The page that was shown last. */
  const [shown, setShown] = useState(isOn ? page.path : undefined);
  if (isOn && shown !== page.path) setShown(page.path);
  if (page.area === undefined || isOn || shown === page.path) return props.children;
  return <AreaOff currentRef={props.currentRef} area={page.area} elementKey={page.key} />;
}

/** „Der Bereich ist ausgeschaltet“, who can change that, and in Expert mode where the element of the address is kept. */
function AreaOff(props: {
  readonly currentRef: string;
  readonly area: Area;
  readonly elementKey?: string | undefined;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const title = t("areas.off.title", { area: t(`areas.names.${props.area}`) });
  usePageTitle(title, props.currentRef);
  return (
    <section className="w-full max-w-[640px] overflow-hidden rounded-xl border border-border bg-surface">
      <h1 className="border-border border-b px-[18px] py-3.5 font-semibold text-base">{title}</h1>
      <div className="flex flex-col gap-2 px-[18px] py-4 text-sm text-text-2">
        <p className="m-0">{t("areas.off.description")}</p>
        {audience === "expert" && props.elementKey !== undefined && (
          <WhereItIs currentRef={props.currentRef} elementKey={props.elementKey} />
        )}
      </div>
      <div className="border-border border-t px-[18px] py-3">
        <Button asChild>
          <Link to="/r/$ref/landscape" params={{ ref: props.currentRef }}>
            {t("shell.notFound.action")}
          </Link>
        </Button>
      </div>
    </section>
  );
}

/** The same in one line, on a page that is there without the area: for an address that was made for its part of it. */
export function AreaOffNote(props: { readonly area: Area }) {
  const { t } = useTranslation();
  return (
    <p
      role="note"
      className="m-0 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2"
      data-area-off={props.area}
    >
      <b className="text-text">{t("areas.off.title", { area: t(`areas.names.${props.area}`) })}.</b>{" "}
      {t("areas.off.description")}
    </p>
  );
}

function WhereItIs(props: { readonly currentRef: string; readonly elementKey: string }) {
  const { t } = useTranslation();
  const model = useCompiled(props.currentRef).data?.model;
  const element = model === undefined ? undefined : findElement(model, props.elementKey);
  const file = element?.provenance.file;
  if (element === undefined || file === undefined) return null;
  return (
    <p className="m-0">
      {t("areas.off.element", { name: element.name })}{" "}
      <code className="font-mono text-[13px] [overflow-wrap:anywhere]">{file}</code>
    </p>
  );
}
