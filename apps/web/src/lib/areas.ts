import { type Area, refKind, type Session } from "@c4visual/api-contract";
import type { ModelElement } from "@c4visual/model";
import { useMemo, useState } from "react";
import type { FileRoutesById } from "../generated/route-tree.gen";
import { useSession } from "./api";

// The one place that says whether an area is shown and what belongs to it (ADR-0055). Off means hidden, for everybody and in every mode; it is no
// permission, and nothing that states a fact becomes untrue: a page of another area keeps the name and loses the link.

/** What every other area rests on; it is always there. */
type Core = "core";

/**
 * The area of every page. The type asks for each route of the generated tree, so a new page does not compile before it says where it belongs; `AreaGate` then
 * hides it. A page that is shared by several areas is core, and asks for its parts.
 */
export const AREA_OF_ROUTE = {
  __root__: "core",
  "/": "core",
  "/account": "core",
  "/admin": "core",
  "/interviews": "core",
  "/login": "core",
  "/account/api-tokens": "core",
  "/account/notifications": "core",
  "/account/password": "core",
  "/admin/ai-settings": "core",
  "/admin/api-tokens": "core",
  "/admin/areas": "core",
  "/admin/audit": "core",
  "/admin/colours": "core",
  "/admin/knowledge-container": "core",
  "/admin/local-accounts": "core",
  "/admin/mail": "core",
  "/admin/mirror": "core",
  "/admin/people": "core",
  "/admin/pictures": "core",
  "/admin/reader-reports": "core",
  "/admin/role-assignments": "core",
  "/admin/role-mappings": "core",
  "/admin/support-file": "core",
  "/admin/work-instructions": "core",
  "/d/$key": "core",
  "/interviews/$id": "core",
  "/interviews/notifications": "core",
  "/interviews/password": "core",
  "/oauth/consent": "core",
  "/r/$ref": "core",
  "/account/": "core",
  "/admin/": "core",
  "/interviews/": "core",
  "/interviews/$id/proposal": "core",
  "/r/$ref/capabilities": "capabilities",
  "/r/$ref/diagnostics": "core",
  "/r/$ref/editor": "core",
  "/r/$ref/instructions": "core",
  "/r/$ref/landscape": "core",
  "/r/$ref/my-area": "core",
  "/interviews/$id/": "core",
  "/r/$ref/": "core",
  "/r/$ref/e/$key": "core",
  "/r/$ref/e/comments": "processComments",
  "/r/$ref/e/interfaces": "core",
  "/r/$ref/e/process-matrix": "core",
  "/r/$ref/instructions_/changes": "core",
  "/r/$ref/instructions_/draft": "core",
  "/r/$ref/instructions_/import": "core",
  "/r/$ref/instructions_/new": "core",
  "/r/$ref/instructions_/test-cases": "core",
  "/r/$ref/kpis/$key": "kpis",
  "/r/$ref/kpis/origin": "kpis",
  "/r/$ref/kpis/reports": "kpis",
  "/r/$ref/masterdata/$id": "core",
  "/r/$ref/masterdata/data-model": "core",
  "/r/$ref/masterdata/data-ownership": "core",
  "/r/$ref/masterdata/transaction-data": "core",
  "/r/$ref/process/$id": "core",
  "/r/$ref/review/interviews": "core",
  "/r/$ref/review/local": "core",
  "/r/$ref/review/waiting": "core",
  "/r/$ref/e/": "core",
  "/r/$ref/kpis/": "kpis",
  "/r/$ref/process/": "core",
  "/r/$ref/review/": "core",
  "/r/$ref/e/data-sources/$key": "core",
  "/r/$ref/e/documents/$key": "core",
  "/r/$ref/e/knowledge/$source": "knowledge",
  "/r/$ref/kpis/$key_/lineage": "kpis",
  "/r/$ref/process/$id_/edit": "core",
  "/r/$ref/review/proposals/$number": "core",
  "/r/$ref/e/data-sources/": "core",
  "/r/$ref/e/documents/$key_/edit": "core",
  "/r/$ref/e/knowledge/$source/$page": "knowledge",
  "/r/$ref/e/knowledge/$source/tables/$table": "knowledge",
} as const satisfies Record<keyof FileRoutesById, Area | Core>;

/** The kinds of elements that only one area shows. */
const AREA_OF_KIND: Partial<Record<ModelElement["kind"], Area>> = {
  valueStream: "valueStreams",
  stage: "valueStreams",
  measure: "kpis",
  report: "kpis",
  capability: "capabilities",
};

export const areaOfKind = (kind: ModelElement["kind"]): Area | undefined => AREA_OF_KIND[kind];

/** The same by the key in an address, before the model is there: the keys of these kinds begin with them. */
const areaOfKey = (key: string): Area | undefined =>
  areaOfKind(key.slice(0, Math.max(key.indexOf(":"), 0)) as ModelElement["kind"]);

/** The area of a page by its matched routes and, for the page of an element, its key; `undefined` for the core. */
export function areaOfPage(routeIds: readonly string[], key = ""): Area | undefined {
  const areas: Readonly<Record<string, Area | Core>> = AREA_OF_ROUTE;
  const own = routeIds.map((id) => areas[id]).find((area) => area !== undefined && area !== "core");
  return (own as Area | undefined) ?? areaOfKey(key);
}

export interface Areas {
  /** Whether people see this area; what belongs to none is always shown. */
  readonly isOn: (area: Area | undefined) => boolean;
  /** The areas that are off, as one text: for the key of what is kept for a set of areas. */
  readonly off: string;
}

/** The areas as they are shown at `currentRef`: the demo company shows all of them. */
export function areasOf(session: Session | undefined, currentRef: string): Areas {
  const off = refKind(currentRef) === "demo" ? [] : (session?.areasOff ?? []);
  return { isOn: (area) => area === undefined || !off.includes(area), off: off.join(" ") };
}

export function useAreas(currentRef: string): Areas {
  const { data } = useSession();
  // While the session is asked for once more there is none: what was off stays off.
  const [session, setSession] = useState(data);
  if (data !== undefined && data !== session) setSession(data);
  return useMemo(() => areasOf(session, currentRef), [session, currentRef]);
}
