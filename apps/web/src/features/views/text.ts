/**
 * Text of the view pages: element names and enum labels, resolved for the audience. Management
 * and KeyUsers read display names; Experts also see DSL paths (element keys without the namespace)
 * and codes (docs/design/README.md, content rules). Diagnostic messages come from
 * `features/diagnostics/render.ts`, which names elements with `qualifiedName`.
 */
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { Translate } from "./names";

export { dslPath, findElement, nameOf, qualifiedName, type Translate } from "./names";

/** `t` of the `ui` namespace (`ns` selects another) without typed keys. */
export function usePlainT(): Translate {
  const { t } = useTranslation();
  const plain = t as unknown as (key: string, options?: object) => unknown;
  return useCallback<Translate>((key, options) => String(plain(key, { ...options })), [plain]);
}

/**
 * The label of a DSL value (`enums:<set>.<value>`); unknown values show as written.
 * `enums:elementKind` is keyed by DSL keyword, so a model kind reads as its keyword there (an
 * attribute group, model kind `attributeGroup`, is a DSL `group`).
 */
export function enumLabel(t: Translate, set: string, value: string | number): string {
  const key = set === "elementKind" && value === "attributeGroup" ? "group" : value;
  return t(`${set}.${key}`, { ns: "enums", defaultValue: String(value) });
}
