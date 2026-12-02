import type { ViewMatrix } from "@c4visual/views";
import { dslPath, type Translate } from "../views/text";

/** Same row/column order, names and cell symbols as MatrixTable; no catalog/template projection. */
export function masterDataRows(t: Translate, matrix: ViewMatrix): string[][] {
  const name = (key: string) => matrix.refs[key]?.name ?? dslPath(key);
  const rows = matrix.rows.map((row) => {
    const cells = new Map(row.cells.map((cell) => [cell.system, cell]));
    const parts = [name(row.object)];
    if (row.level === "group") parts.push(name(row.data));
    if (row.severity !== undefined) parts.push(t(`diagnostics.severity.${row.severity}`));
    return [
      parts.join(" · "),
      row.maintainedBy.map(name).join(", "),
      ...matrix.systems.map((system) => {
        const cell = cells.get(system);
        return cell === undefined ? "" : t(`views.matrix.cell.${cell.kind}.symbol`);
      }),
    ];
  });
  return [
    [
      t("views.matrix.column.data"),
      t("views.matrix.column.maintainedBy"),
      ...matrix.systems.map(name),
    ],
    ...rows,
  ];
}
