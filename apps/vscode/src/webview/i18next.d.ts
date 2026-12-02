// Typed translation keys, as apps/web declares them (apps/web/src/i18n/i18next.d.ts):
// `t("editor.preview.title")` is checked against the German resources of `@c4visual/i18n`. The
// extension compiles diagram-ui's sources with them, as the web app does.
import type { LocaleResources } from "@c4visual/i18n";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "ui";
    resources: LocaleResources;
  }
}
