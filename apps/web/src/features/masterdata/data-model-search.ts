import type { DataKey } from "@c4visual/model";

/**
 * The search of the Datenmodell tab (`/r/$ref/masterdata/data-model`): which of
 * „Diagramm | Busmatrix“ shows (`view=busMatrix`; absent: the diagram, the default), the record
 * whose star the diagram shows (`focus=data:rechnungsposition`; absent: the overview) and
 * „Einfärben nach“ (`colorBy=leadingSystem` or `colorBy=standard`, absent: Führendes System, the
 * diagram's start). Each is its own address, so a record's star is a link, Back returns to the
 * overview and a copied link shows the same picture, an explicit Standard uncoloured.
 */
export interface DataModelSearch {
  readonly view?: "busMatrix" | undefined;
  readonly focus?: DataKey | undefined;
  readonly colorBy?: "leadingSystem" | "standard" | undefined;
}

/** The colouring the diagram draws: the URL's, else Führendes System; `standard` none. */
export function dataModelColoring(search: DataModelSearch): "leadingSystem" | undefined {
  return search.colorBy === "standard" ? undefined : "leadingSystem";
}

/** A data key as the DSL writes it: `data:` and a path, no longer than a key can sensibly be. */
const DATA_KEY = /^data:\S{1,200}$/u;

/**
 * `validateSearch` of the Datenmodell tab. Every key stays in the result, an invalid one as
 * `undefined`: the router lays the validated search over the raw one, so a missing key would keep
 * the raw value (as `parseMasterDataMatrixSearch` does).
 */
export function parseDataModelSearch(search: Record<string, unknown>): DataModelSearch {
  const view = search.view === "busMatrix" ? search.view : undefined;
  const focus =
    view === undefined && typeof search.focus === "string" && DATA_KEY.test(search.focus)
      ? (search.focus as DataKey)
      : undefined;
  const colorBy =
    view === undefined && (search.colorBy === "leadingSystem" || search.colorBy === "standard")
      ? search.colorBy
      : undefined;
  return { view, focus, colorBy };
}

/** The search of a record's star in the diagram, keeping the colouring. */
export function starSearch(focus: DataKey, colorBy?: DataModelSearch["colorBy"]): DataModelSearch {
  return { focus, ...(colorBy === undefined ? {} : { colorBy }) };
}
