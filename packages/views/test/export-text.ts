import { getResources, type Locale } from "@c4visual/i18n";
import type { LabelText } from "@c4visual/views";

/** Resolve the same namespace/count labels as the view worker, failing on missing resources. */
export function exportLabelText(locale: Locale): LabelText {
  return (label) => {
    if ("text" in label) return label.text;
    const params = label.params ?? {};
    const key =
      params.count === undefined
        ? label.key
        : `${label.key}_${params.count === 1 ? "one" : "other"}`;
    const template = key
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          typeof node === "object" && node !== null
            ? (node as Record<string, unknown>)[part]
            : undefined,
        getResources(locale, params.ns === "enums" ? "enums" : "ui"),
      );
    if (typeof template !== "string" && typeof params.defaultValue === "string")
      return params.defaultValue;
    if (typeof template !== "string") throw new Error(`Missing export label ${key}`);
    return template.replace(/\{\{(\w+)\}\}/gu, (_, name: string) => String(params[name]));
  };
}
