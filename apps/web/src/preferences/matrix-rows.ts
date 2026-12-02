import { readPreference, writePreference } from "./storage";

/**
 * Which list of a matrix goes down: the Datenhoheitsmatrix's data or systems,
 * „Prozesse × Systeme“'s processes or systems (the Busmatrix has no switch). A
 * presentation preference per user and matrix, never part of the address: this browser's
 * `localStorage` keyed by user id, as the colour profile's fallback
 * (`c4v.matrixRows.<matrix>.<user>`); every access is guarded (`storage.ts`), so a failed read is
 * "not chosen" and the default applies.
 */
export type MatrixId = "dataOwnership" | "processMatrix";

function storageKey(matrix: MatrixId, userId: string): string {
  return `matrixRows.${matrix}.${userId}`;
}

/** The list chosen last for `matrix` by `userId`, if it is one of `axes`. */
export function loadMatrixRows<A extends string>(
  matrix: MatrixId,
  userId: string,
  axes: readonly A[],
): A | undefined {
  const stored = readPreference(storageKey(matrix, userId));
  return axes.find((axis) => axis === stored);
}

export function saveMatrixRows(matrix: MatrixId, userId: string, axis: string): void {
  writePreference(storageKey(matrix, userId), axis);
}
