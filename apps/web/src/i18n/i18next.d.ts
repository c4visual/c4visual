// Typed translation keys: `t("shell.theme.dark")` is checked against the German resources of
// `@c4visual/i18n`, which define the shape of every locale.
import type { LocaleResources } from "@c4visual/i18n";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "ui";
    resources: LocaleResources;
  }
}
