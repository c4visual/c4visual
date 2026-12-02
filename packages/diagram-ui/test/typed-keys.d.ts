// Typed translation keys, as apps/web declares them (apps/web/src/i18n/i18next.d.ts). The app
// compiles this source package with them, so `pnpm typecheck` here checks src the same way.
import type { LocaleResources } from "@c4visual/i18n";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "ui";
    resources: LocaleResources;
  }
}
